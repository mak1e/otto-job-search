# Build from repository root so tools/ and cover_letters/ stay single-source-of-truth:
#   docker build -f services/latex-worker/Dockerfile -t otto-render-worker .
FROM python:3.12-slim-bookworm

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    OTTO_REPO_ROOT=/app \
    PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium

# Install Poppler (pdftotext -bbox, pdftoppm), system Chromium, and reproducible TeX Live (LuaLaTeX + XeLaTeX)
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates \
      chromium \
      fontconfig \
      fonts-liberation \
      fonts-noto-core \
      libatomic1 \
      poppler-utils \
      texlive-fonts-extra \
      texlive-fonts-recommended \
      texlive-latex-extra \
      texlive-luatex \
      texlive-xetex \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY services/latex-worker/requirements.txt /app/services/latex-worker/requirements.txt
RUN pip install --no-cache-dir -r /app/services/latex-worker/requirements.txt

# Copy canonical repo tools, stock cover letter assets, and service code
COPY tools /app/tools
COPY cover_letters/cover.cls /app/cover_letters/cover.cls
COPY cover_letters/OpenFonts /app/cover_letters/OpenFonts
COPY services/latex-worker/app.py /app/services/latex-worker/app.py

# Run unprivileged for defense-in-depth when compiling AI-generated TeX / HTML
RUN useradd --create-home --shell /usr/sbin/nologin appuser \
    && chown -R appuser:appuser /app
USER appuser

EXPOSE 8080
CMD ["sh", "-c", "uvicorn app:app --app-dir /app/services/latex-worker --host 0.0.0.0 --port ${PORT:-8080}"]
