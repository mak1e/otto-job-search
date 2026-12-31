"""Private GCP Cloud Run render & posting-integrity microservice for Otto.

Reuses the repository's canonical deterministic tools without duplication:
  - tools/posting_guard.py  (prompt-injection & hidden-HTML sanitization)
  - tools/verify_pdf.py     (page count, --ascii-dates Workday check, ATS text layer)
  - tools/verify_layout.py  (Poppler -bbox orphan, >100pt hole, footer checks)
  - cover_letters/cover.cls + cover_letters/OpenFonts/ (stock LaTeX cover letter)

Designed to run in `australia-southeast1` with `--min-instances=0` and
`--invoker-iam-check` (private IAM + optional defense-in-depth shared token).
"""

from __future__ import annotations

import base64
import hmac
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any, Literal

try:
    from fastapi import FastAPI, Header, HTTPException
    from pydantic import BaseModel, Field
except ImportError:  # Allows stdlib-only unit testing of core guard helpers
    FastAPI = None  # type: ignore[assignment]
    Header = None  # type: ignore[assignment]
    HTTPException = None  # type: ignore[assignment]
    BaseModel = object  # type: ignore[assignment]
    Field = lambda *a, **k: None  # type: ignore[assignment]

REPO_ROOT = Path(os.environ.get("OTTO_REPO_ROOT", Path(__file__).resolve().parents[2]))
TOOLS_DIR = REPO_ROOT / "tools"
COVER_ASSETS_DIR = REPO_ROOT / "cover_letters"
WORKER_TOKEN = os.environ.get("OTTO_WORKER_TOKEN", "")
LATEX_TIMEOUT_SEC = int(os.environ.get("OTTO_LATEX_TIMEOUT_SEC", "60"))


def verify_worker_token(provided: str | None) -> bool:
    if not WORKER_TOKEN:
        return True
    if not provided:
        return False
    return hmac.compare_digest(provided.encode("utf-8"), WORKER_TOKEN.encode("utf-8"))


def run_posting_guard_local(content: str, mode: Literal["html", "text"] = "text") -> dict[str, Any]:
    """Runs the repository's tools/posting_guard.py on untrusted posting input."""
    guard_script = TOOLS_DIR / "posting_guard.py"
    if not guard_script.is_file():
        raise RuntimeError(f"posting_guard.py not found at {guard_script}")

    with tempfile.TemporaryDirectory(prefix="otto-guard-") as tmpdir:
        in_path = Path(tmpdir) / ("posting.html" if mode == "html" else "posting.txt")
        in_path.write_text(content, encoding="utf-8")

        flag = "--html" if mode == "html" else "--text"
        proc = subprocess.run(
            [sys.executable, str(guard_script), "--in", str(in_path), flag, "--json"],
            capture_output=True,
            text=True,
            timeout=20,
            check=False,
        )
        if proc.returncode != 0:
            raise RuntimeError(f"posting_guard exited {proc.returncode}: {proc.stderr[:300]}")

        stdout = proc.stdout
        lines = stdout.splitlines()
        verdict = lines[0].strip() if lines else "unknown"

        findings_marker = "--- findings ---"
        text_marker = "--- text ---"
        f_idx = stdout.find(findings_marker)
        t_idx = stdout.find(text_marker)

        findings_obj: dict[str, Any] = {}
        cleaned_text = ""
        if f_idx != -1 and t_idx != -1 and t_idx > f_idx:
            raw_json = stdout[f_idx + len(findings_marker) : t_idx].strip()
            try:
                findings_obj = json.loads(raw_json)
            except json.JSONDecodeError:
                findings_obj = {}
            cleaned_text = stdout[t_idx + len(text_marker) :].lstrip("\r\n")
        else:
            cleaned_text = content

        invisible_map = findings_obj.get("invisible", {})
        invisible_total = (
            sum(int(v) for v in invisible_map.values() if isinstance(v, (int, float)))
            if isinstance(invisible_map, dict)
            else 0
        )

        hidden_blocks = findings_obj.get("hidden_blocks", [])
        instruction_lines = findings_obj.get("instruction_lines", [])
        hidden_urls = findings_obj.get("hidden_urls", [])
        mixed_script = findings_obj.get("mixed_script", [])

        flagged = "⚠" in verdict or bool(instruction_lines) or bool(mixed_script)
        summary_findings: list[str] = []
        for line in instruction_lines[:10]:
            summary_findings.append(f"instruction_line: {line}")
        for word in mixed_script[:10]:
            summary_findings.append(f"mixed_script: {word}")

        return {
            "verdict": verdict,
            "flagged": flagged,
            "cleanedText": cleaned_text,
            "counts": {
                "hiddenBlocks": len(hidden_blocks) if isinstance(hidden_blocks, list) else 0,
                "instructionLines": len(instruction_lines) if isinstance(instruction_lines, list) else 0,
                "hiddenUrls": len(hidden_urls) if isinstance(hidden_urls, list) else 0,
                "invisibleChars": invisible_total,
                "mixedScriptWords": len(mixed_script) if isinstance(mixed_script, list) else 0,
            },
            "findings": summary_findings,
        }


def _verify_compiled_pdf(pdf_path: Path, expected_pages: int, kind: Literal["cv", "cover_letter"]) -> dict[str, Any]:
    """Runs verify_pdf.py, verify_layout.py, and pdftoppm PNG rendering on a compiled PDF."""
    pdf_issues: list[str] = []
    layout_issues: list[str] = []
    ats_text = ""

    txt_dump = pdf_path.with_suffix(".txt")
    verify_pdf_cmd = [
        sys.executable,
        str(TOOLS_DIR / "verify_pdf.py"),
        str(pdf_path),
        "--pages",
        str(expected_pages),
        "--dump-text",
        str(txt_dump),
    ]
    if kind == "cv":
        verify_pdf_cmd.append("--ascii-dates")

    pdf_proc = subprocess.run(verify_pdf_cmd, capture_output=True, text=True, timeout=20, check=False)
    if pdf_proc.returncode != 0:
        pdf_issues.extend(
            line.strip()
            for line in (pdf_proc.stdout + "\n" + pdf_proc.stderr).splitlines()
            if line.strip()
        )
    if txt_dump.is_file():
        ats_text = txt_dump.read_text(encoding="utf-8", errors="replace")

    layout_proc = subprocess.run(
        [sys.executable, str(TOOLS_DIR / "verify_layout.py"), str(pdf_path)],
        capture_output=True,
        text=True,
        timeout=20,
        check=False,
    )
    if layout_proc.returncode == 1:
        layout_issues.extend(
            line.strip()
            for line in (layout_proc.stdout + "\n" + layout_proc.stderr).splitlines()
            if line.strip()
        )

    page_pngs: list[str] = []
    if shutil.which("pdftoppm"):
        png_prefix = pdf_path.parent / "page"
        subprocess.run(
            ["pdftoppm", "-png", "-r", "144", str(pdf_path), str(png_prefix)],
            capture_output=True,
            timeout=25,
            check=False,
        )
        for png_file in sorted(pdf_path.parent.glob("page-*.png")):
            page_pngs.append(base64.b64encode(png_file.read_bytes()).decode("ascii"))

    return {
        "atsText": ats_text,
        "pdfIssues": pdf_issues,
        "layoutIssues": layout_issues,
        "pagePngsBase64": page_pngs,
        "pageCount": len(page_pngs) if page_pngs else expected_pages,
    }


def compile_latex_document(
    source: str,
    kind: Literal["cv", "cover_letter"],
    expected_pages: int,
) -> dict[str, Any]:
    """Compiles a CV (lualatex) or cover letter (xelatex) with -no-shell-escape."""
    engine: Literal["lualatex", "xelatex"] = "lualatex" if kind == "cv" else "xelatex"
    if not shutil.which(engine):
        return {
            "ok": False,
            "engine": engine,
            "pageCount": 0,
            "error": f"{engine} is not installed in this container.",
        }

    with tempfile.TemporaryDirectory(prefix="otto-tex-") as tmpdir:
        work = Path(tmpdir)
        if kind == "cover_letter":
            cls_src = COVER_ASSETS_DIR / "cover.cls"
            fonts_src = COVER_ASSETS_DIR / "OpenFonts"
            if cls_src.is_file():
                shutil.copy2(cls_src, work / "cover.cls")
            if fonts_src.is_dir():
                shutil.copytree(fonts_src, work / "OpenFonts")

        tex_path = work / "document.tex"
        tex_path.write_text(source, encoding="utf-8")

        # Hard security invariant: always pass -no-shell-escape on untrusted/AI-generated TeX.
        cmd = [
            engine,
            "-no-shell-escape",
            "-interaction=nonstopmode",
            "-halt-on-error",
            "document.tex",
        ]
        proc = subprocess.run(
            cmd,
            cwd=work,
            capture_output=True,
            text=True,
            timeout=LATEX_TIMEOUT_SEC,
            check=False,
        )

        pdf_path = work / "document.pdf"
        if proc.returncode != 0 or not pdf_path.is_file():
            err_lines = [ln for ln in proc.stdout.splitlines() if ln.startswith("!")]
            return {
                "ok": False,
                "engine": engine,
                "pageCount": 0,
                "error": "; ".join(err_lines[:5]) or proc.stderr[:400] or "LaTeX compilation failed.",
            }

        checks = _verify_compiled_pdf(pdf_path, expected_pages=expected_pages, kind=kind)
        return {
            "ok": not checks["pdfIssues"] and not checks["layoutIssues"],
            "engine": engine,
            "pageCount": checks["pageCount"],
            "pdfBase64": base64.b64encode(pdf_path.read_bytes()).decode("ascii"),
            "pagePngsBase64": checks["pagePngsBase64"],
            "atsText": checks["atsText"],
            "layoutIssues": checks["layoutIssues"],
            "pdfIssues": checks["pdfIssues"],
        }


def render_html_document(
    source_html: str,
    kind: Literal["cv", "cover_letter"],
    expected_pages: int,
) -> dict[str, Any]:
    """Renders an HTML ATS CV/cover template to A4 PDF via headless Chromium with network blocked."""
    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        return {
            "ok": False,
            "engine": "html_playwright",
            "pageCount": 0,
            "error": "Playwright is not installed in this container.",
        }

    with tempfile.TemporaryDirectory(prefix="otto-html-") as tmpdir:
        pdf_path = Path(tmpdir) / "document.pdf"
        with sync_playwright() as p:
            executable_path = os.environ.get("PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH") or None
            browser = p.chromium.launch(
                headless=True,
                executable_path=executable_path,
                args=["--no-sandbox", "--disable-dev-shm-usage"],
            )
            context = browser.new_context()
            page = context.new_page()
            # Block all outbound network requests while rendering HTML to eliminate SSRF.
            page.route("**/*", lambda route: route.abort())
            page.set_content(source_html, wait_until="load")
            page.pdf(path=str(pdf_path), format="A4", print_background=True)
            browser.close()

        checks = _verify_compiled_pdf(pdf_path, expected_pages=expected_pages, kind=kind)
        return {
            "ok": not checks["pdfIssues"] and not checks["layoutIssues"],
            "engine": "html_playwright",
            "pageCount": checks["pageCount"],
            "pdfBase64": base64.b64encode(pdf_path.read_bytes()).decode("ascii"),
            "pagePngsBase64": checks["pagePngsBase64"],
            "atsText": checks["atsText"],
            "layoutIssues": checks["layoutIssues"],
            "pdfIssues": checks["pdfIssues"],
        }


if FastAPI is not None:

    class GuardRequest(BaseModel):
        content: str = Field(..., min_length=1, max_length=250_000)
        mode: Literal["html", "text"] = "text"

    class RenderRequest(BaseModel):
        kind: Literal["cv", "cover_letter"]
        source: str = Field(..., min_length=10, max_length=250_000)
        expected_pages: int = Field(default=2, ge=1, le=5)

    app = FastAPI(title="Otto Render & Posting Guard Worker", version="0.1.0")

    def _require_token(x_otto_worker_token: str | None) -> None:
        if not verify_worker_token(x_otto_worker_token):
            raise HTTPException(status_code=401, detail="Invalid worker token")

    @app.get("/healthz")
    def healthz() -> dict[str, Any]:
        return {
            "ok": True,
            "service": "otto-render-worker",
            "lualatex": bool(shutil.which("lualatex")),
            "xelatex": bool(shutil.which("xelatex")),
            "pdftoppm": bool(shutil.which("pdftoppm")),
            "pdftotext": bool(shutil.which("pdftotext")),
        }

    @app.post("/guard")
    def guard_endpoint(
        req: GuardRequest,
        x_otto_worker_token: str | None = Header(default=None),
    ) -> dict[str, Any]:
        _require_token(x_otto_worker_token)
        return run_posting_guard_local(req.content, mode=req.mode)

    @app.post("/render/latex")
    def render_latex_endpoint(
        req: RenderRequest,
        x_otto_worker_token: str | None = Header(default=None),
    ) -> dict[str, Any]:
        _require_token(x_otto_worker_token)
        return compile_latex_document(req.source, kind=req.kind, expected_pages=req.expected_pages)

    @app.post("/render/html")
    def render_html_endpoint(
        req: RenderRequest,
        x_otto_worker_token: str | None = Header(default=None),
    ) -> dict[str, Any]:
        _require_token(x_otto_worker_token)
        return render_html_document(req.source, kind=req.kind, expected_pages=req.expected_pages)
