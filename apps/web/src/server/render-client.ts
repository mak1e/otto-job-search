import { z } from "zod";
import type { OttoEnv } from "./env";

export const PostingGuardResponseSchema = z.object({
  verdict: z.string(),
  flagged: z.boolean(),
  cleanedText: z.string(),
  counts: z.object({
    hiddenBlocks: z.number().int().nonnegative(),
    instructionLines: z.number().int().nonnegative(),
    hiddenUrls: z.number().int().nonnegative(),
    invisibleChars: z.number().int().nonnegative(),
    mixedScriptWords: z.number().int().nonnegative(),
  }),
  findings: z.array(z.string()).default([]),
});
export type PostingGuardResponse = z.infer<typeof PostingGuardResponseSchema>;

export const RenderPdfResponseSchema = z.object({
  ok: z.boolean(),
  engine: z.enum(["lualatex", "xelatex", "html_playwright"]),
  pageCount: z.number().int().nonnegative(),
  pdfBase64: z.string().optional(),
  pagePngsBase64: z.array(z.string()).default([]),
  atsText: z.string().default(""),
  layoutIssues: z.array(z.string()).default([]),
  pdfIssues: z.array(z.string()).default([]),
  error: z.string().optional(),
});
export type RenderPdfResponse = z.infer<typeof RenderPdfResponseSchema>;

function buildAuthHeaders(env: OttoEnv): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (env.CLOUD_RUN_SHARED_TOKEN) {
    headers["X-Otto-Worker-Token"] = env.CLOUD_RUN_SHARED_TOKEN;
  }
  return headers;
}

/**
 * Invokes the private GCP Cloud Run service (`services/latex-worker`) to run
 * the repository's deterministic `tools/posting_guard.py` sanitizer.
 */
export async function runPostingGuardRemote(params: {
  env: OttoEnv;
  rawContent: string;
  mode: "html" | "text";
}): Promise<PostingGuardResponse> {
  const baseUrl = params.env.CLOUD_RUN_RENDER_URL.replace(/\/+$/, "");
  const response = await fetch(`${baseUrl}/guard`, {
    method: "POST",
    headers: buildAuthHeaders(params.env),
    body: JSON.stringify({ content: params.rawContent, mode: params.mode }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Cloud Run /guard failed (${response.status}): ${body.slice(0, 300)}`);
  }

  return PostingGuardResponseSchema.parse(await response.json());
}

/**
 * Invokes the private GCP Cloud Run service to compile either a LaTeX CV/cover letter
 * (`lualatex` / `xelatex` with `-no-shell-escape`) or an HTML/Playwright ATS template,
 * then run `tools/verify_pdf.py` + `tools/verify_layout.py` + PNG rendering.
 */
export async function renderDocumentRemote(params: {
  env: OttoEnv;
  kind: "cv" | "cover_letter";
  engine: "html_playwright" | "latex_moderncv";
  source: string;
  expectedPages: number;
}): Promise<RenderPdfResponse> {
  const baseUrl = params.env.CLOUD_RUN_RENDER_URL.replace(/\/+$/, "");
  const endpoint = params.engine === "latex_moderncv" ? "/render/latex" : "/render/html";

  const response = await fetch(`${baseUrl}${endpoint}`, {
    method: "POST",
    headers: buildAuthHeaders(params.env),
    body: JSON.stringify({
      kind: params.kind,
      source: params.source,
      expected_pages: params.expectedPages,
    }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Cloud Run ${endpoint} failed (${response.status}): ${body.slice(0, 300)}`);
  }

  return RenderPdfResponseSchema.parse(await response.json());
}
