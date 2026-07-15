"""Local file ingestion for the Documents workspace: discover supported files, extract text, chunk.

Extracts a wide variety of local file types — PDFs, Office docs (Word/Excel/PowerPoint), OpenDocument,
EPUB, RTF, HTML, and every common text/code/data format. Each extractor is best-effort and isolated
(a bad file yields "" rather than aborting the whole ingest). Pure/sync helpers — call via
run_in_threadpool from async code. Reads the user's own local files; nothing leaves the machine.
"""

from __future__ import annotations

import os
from html.parser import HTMLParser
from pathlib import Path

# Plain-text / code / data — read directly as UTF-8.
TEXT_EXTS = {
    ".md", ".markdown", ".txt", ".rst", ".csv", ".tsv", ".log", ".json", ".jsonl", ".yaml", ".yml",
    ".toml", ".ini", ".cfg", ".conf", ".env", ".py", ".js", ".ts", ".tsx", ".jsx", ".go", ".rs",
    ".java", ".kt", ".c", ".cpp", ".cc", ".h", ".hpp", ".cs", ".rb", ".php", ".swift", ".scala",
    ".sh", ".bash", ".zsh", ".ps1", ".bat", ".css", ".scss", ".less", ".sql", ".r", ".lua", ".pl",
    ".tex", ".srt", ".vtt",
}
PDF_EXTS = {".pdf"}
HTML_EXTS = {".html", ".htm", ".xhtml", ".xml"}
# Rich document formats — parsed via dedicated libraries.
DOC_EXTS = {".docx", ".xlsx", ".pptx", ".rtf", ".epub", ".odt", ".ods", ".odp"}
# Images — OCR'd with the local vision model (done asynchronously in the documents service).
IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".tiff", ".tif"}
SUPPORTED = TEXT_EXTS | PDF_EXTS | HTML_EXTS | DOC_EXTS | IMAGE_EXTS

_SKIP_DIRS = {"node_modules", "__pycache__", ".git", ".venv", "venv", "dist", "build", ".next", "out", ".cache"}
MAX_FILE_BYTES = 25_000_000  # 25 MB — comfortably covers real Office docs / PDFs / EPUBs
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


# ── per-format extractors (each best-effort: return "" on any failure) ────────
class _HTMLText(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self._parts: list[str] = []
        self._skip = 0

    def handle_starttag(self, tag: str, attrs) -> None:  # noqa: ANN001
        if tag in ("script", "style", "head"):
            self._skip += 1

    def handle_endtag(self, tag: str) -> None:
        if tag in ("script", "style", "head") and self._skip:
            self._skip -= 1

    def handle_data(self, data: str) -> None:
        if not self._skip and data.strip():
            self._parts.append(data)

    def text(self) -> str:
        return " ".join(" ".join(self._parts).split())


def _strip_html(html: str) -> str:
    p = _HTMLText()
    try:
        p.feed(html)
    except Exception:
        pass
    return p.text()


def _pdf_text(path: Path) -> str:
    # Prefer PyMuPDF (cleaner text + layout); fall back to pypdf.
    try:
        import fitz  # PyMuPDF

        with fitz.open(str(path)) as doc:
            return "\n".join(page.get_text() for page in doc).strip()
    except Exception:
        pass
    try:
        from pypdf import PdfReader

        reader = PdfReader(str(path))
        return "\n".join((page.extract_text() or "") for page in reader.pages)
    except Exception:
        return ""


def _docx_text(path: Path) -> str:
    try:
        import docx

        d = docx.Document(str(path))
        parts = [p.text for p in d.paragraphs if p.text]
        for tbl in d.tables:
            for row in tbl.rows:
                cells = [c.text for c in row.cells if c.text]
                if cells:
                    parts.append("\t".join(cells))
        return "\n".join(parts)
    except Exception:
        return ""


def _xlsx_text(path: Path) -> str:
    try:
        import openpyxl

        wb = openpyxl.load_workbook(str(path), read_only=True, data_only=True)
        out: list[str] = []
        for ws in wb.worksheets:
            out.append(f"# {ws.title}")
            for row in ws.iter_rows(values_only=True):
                cells = [str(c) for c in row if c is not None]
                if cells:
                    out.append("\t".join(cells))
        wb.close()
        return "\n".join(out)
    except Exception:
        return ""


def _pptx_text(path: Path) -> str:
    try:
        from pptx import Presentation

        prs = Presentation(str(path))
        out: list[str] = []
        for i, slide in enumerate(prs.slides, 1):
            out.append(f"# Slide {i}")
            for shape in slide.shapes:
                if shape.has_text_frame and shape.text_frame.text.strip():
                    out.append(shape.text_frame.text)
                if shape.has_table:
                    for row in shape.table.rows:
                        out.append("\t".join(c.text for c in row.cells))
        return "\n".join(out)
    except Exception:
        return ""


def _rtf_text(path: Path) -> str:
    try:
        from striprtf.striprtf import rtf_to_text

        return rtf_to_text(path.read_text("utf-8", errors="ignore"))
    except Exception:
        return ""


def _epub_text(path: Path) -> str:
    try:
        import ebooklib
        from ebooklib import epub

        book = epub.read_epub(str(path))
        out: list[str] = []
        for item in book.get_items():
            if item.get_type() == ebooklib.ITEM_DOCUMENT:
                out.append(_strip_html(item.get_content().decode("utf-8", "ignore")))
        return "\n".join(t for t in out if t)
    except Exception:
        return ""


def _odf_text(path: Path) -> str:
    try:
        from odf import teletype, text
        from odf.opendocument import load

        doc = load(str(path))
        return "\n".join(teletype.extractText(p) for p in doc.getElementsByType(text.P))
    except Exception:
        return ""


def _html_text(path: Path) -> str:
    try:
        return _strip_html(path.read_text("utf-8", errors="ignore"))
    except Exception:
        return ""


def extract_text(path: Path) -> str:
    """Extract plain text from a supported file, routing by extension. Best-effort ('' on failure).

    Images return '' here — they are OCR'd asynchronously in the documents service (needs the model).
    """
    ext = path.suffix.lower()
    if ext in IMAGE_EXTS:
        return ""
    if ext in PDF_EXTS:
        return _pdf_text(path)
    if ext == ".docx":
        return _docx_text(path)
    if ext == ".xlsx":
        return _xlsx_text(path)
    if ext == ".pptx":
        return _pptx_text(path)
    if ext == ".rtf":
        return _rtf_text(path)
    if ext == ".epub":
        return _epub_text(path)
    if ext in {".odt", ".ods", ".odp"}:
        return _odf_text(path)
    if ext in HTML_EXTS:
        return _html_text(path)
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


def is_image(path: Path) -> bool:
    return path.suffix.lower() in IMAGE_EXTS


def render_pdf_pages(path: Path, dpi: int = 150, max_pages: int = 30) -> list[bytes]:
    """Render PDF pages to PNG bytes (for OCR of scanned PDFs). Capped at max_pages."""
    out: list[bytes] = []
    try:
        import fitz  # PyMuPDF

        with fitz.open(str(path)) as doc:
            for i, page in enumerate(doc):
                if i >= max_pages:
                    break
                out.append(page.get_pixmap(dpi=dpi).tobytes("png"))
    except Exception:
        return out
    return out
