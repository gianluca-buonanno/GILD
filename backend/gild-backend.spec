# -*- mode: python ; coding: utf-8 -*-
"""PyInstaller spec for the GILD desktop backend (Phase 2).

Freezes desktop_server.py + the whole `gild` package + its heavy native deps into a onedir
bundle at dist/gild-backend/. The Electron shell spawns dist/gild-backend/gild-backend.exe.

Build (from backend/, in the project venv):
    pyinstaller --noconfirm gild-backend.spec
or:  ./tasks.ps1 freeze
"""

from PyInstaller.utils.hooks import collect_all, collect_submodules

datas = [("gild/static", "gild/static")]  # the built Next UI, served by FastAPI at runtime
binaries = []
hiddenimports = []

# Heavy / native packages — grab code + data files + DLLs wholesale so nothing is missed.
# Document extractors (docx/pptx/lxml) are lazily imported inside functions, so PyInstaller can't
# see them from static analysis — collect them explicitly (docx/pptx also ship template data files).
for _pkg in (
    "onnxruntime",
    "fastembed",
    "pyarrow",
    "lancedb",
    "lance",
    "numpy",
    "tokenizers",
    "huggingface_hub",
    "docx",   # python-docx
    "pptx",   # python-pptx
    "lxml",   # native XML — used by docx/pptx/ebooklib
    "fitz",   # PyMuPDF — native PDF text + page rendering (OCR)
    "pymupdf",
    "faster_whisper",  # local speech-to-text (Voice) — ships model config data files
    "ctranslate2",     # native inference backend for faster-whisper (DLLs)
    "av",              # PyAV — faster-whisper's audio decoder (bundles ffmpeg libs)
):
    try:
        _d, _b, _h = collect_all(_pkg)
        datas += _d
        binaries += _b
        hiddenimports += _h
    except Exception as exc:  # a package may be absent; the app degrades gracefully
        print(f"[spec] collect_all({_pkg}) skipped: {exc}")

# Dynamically-imported pure-Python packages (module loader, uvicorn runners, scheduler, dialects,
# and the lazily-imported document extractors).
for _pkg in (
    "gild", "uvicorn", "apscheduler", "sqlalchemy.dialects", "mcp",
    "openpyxl", "odf", "ebooklib", "striprtf",
):
    try:
        hiddenimports += collect_submodules(_pkg)
    except Exception as exc:
        print(f"[spec] collect_submodules({_pkg}) skipped: {exc}")

hiddenimports += [
    "aiosqlite",
    "sqlalchemy.dialects.sqlite.aiosqlite",
    "pydantic",
    "pydantic_core",
    "orjson",
    "psutil",
    "anyio",
    "uvicorn.loops.asyncio",
    "uvicorn.protocols.http.h11_impl",
    "uvicorn.protocols.websockets.auto",
    "uvicorn.lifespan.on",
]

hiddenimports = list(dict.fromkeys(hiddenimports))  # dedupe

a = Analysis(
    ["desktop_server.py"],
    pathex=[],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=["tkinter", "pytest", "_pytest", "ruff", "matplotlib", "IPython", "notebook"],
    noarchive=False,
)

pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="gild-backend",
    console=True,  # uvicorn logs to stdout; Electron captures it (window is hidden on spawn)
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
)

coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=False,  # UPX can corrupt onnxruntime DLLs and trip antivirus — leave off
    upx_exclude=[],
    name="gild-backend",
)
