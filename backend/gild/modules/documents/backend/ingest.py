"""Local file ingestion for the Documents workspace: discover supported files, extract text, chunk.

Pure/sync helpers (call via run_in_threadpool from async code). Reads user-chosen local paths (or
uploaded blobs) directly — this is the user's own machine and their own data; nothing leaves it.
"""

from __future__ import annotations

import os
from pathlib import Path

TEXT_EXTS = {
    ".md", ".markdown", ".txt", ".rst", ".csv", ".log", ".json", ".yaml", ".yml", ".toml", ".ini",
    ".py", ".js", ".ts", ".tsx", ".jsx", ".go", ".rs", ".java", ".c", ".cpp", ".h", ".hpp", ".cs",
    ".rb", ".php", ".sh", ".ps1", ".html", ".css", ".scss", ".sql", ".xml",
}
PDF_EXTS = {".pdf"}
SUPPORTED = TEXT_EXTS | PDF_EXTS

_SKIP_DIRS = {"node_modules", "__pycache__", ".git", ".venv", "venv", "dist", "build", ".next", "out", ".cache"}
MAX_FILE_BYTES = 6_000_000
CHUNK = 1200
OVERLAP = 200


def walk_files(root: Path) -> list[Path]:
    """All supported, reasonably-sized files under a folder (or the file itself)."""
    if root.is_file():
        if root.suffix.lower() not in SUPPORTED:
            return []
        try:
            return [root] if root.stat().st_size <= MAX_FILE_BYTES else []
        except OSError:
            return []
    found: list[Path] = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if not d.startswith(".") and d not in _SKIP_DIRS]
        for fn in filenames:
            p = Path(dirpath) / fn
            if p.suffix.lower() not in SUPPORTED:
                continue
            try:
                if p.stat().st_size <= MAX_FILE_BYTES:
                    found.append(p)
            except OSError:
                pass
    return found


def _pdf_text(path: Path) -> str:
    try:
        from pypdf import PdfReader

        reader = PdfReader(str(path))
        return "\n".join((page.extract_text() or "") for page in reader.pages)
    except Exception:
        return ""


def extract_text(path: Path) -> str:
    if path.suffix.lower() in PDF_EXTS:
        return _pdf_text(path)
    try:
        return path.read_text("utf-8", errors="ignore")
    except Exception:
        return ""


def chunk_text(text: str, size: int = CHUNK, overlap: int = OVERLAP) -> list[str]:
    text = (text or "").strip()
    if not text:
        return []
    out: list[str] = []
    i = 0
    n = len(text)
    step = max(1, size - overlap)
    while i < n:
        piece = text[i : i + size].strip()
        if piece:
            out.append(piece)
        i += step
    return out
