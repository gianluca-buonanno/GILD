"""Frozen entry point for the GILD desktop backend (the PyInstaller target).

The Electron shell spawns this executable with `--port <n>`; it serves the FastAPI app under
uvicorn on loopback. Kept tiny so PyInstaller's dependency analysis starts from a clean root.
In dev you can also run it directly:  python desktop_server.py --port 8000
"""

from __future__ import annotations

import argparse
import multiprocessing


def main() -> None:
    parser = argparse.ArgumentParser(prog="gild-backend")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args()

    import uvicorn

    from gild.main import app

    uvicorn.run(app, host=args.host, port=args.port, log_level="info")


if __name__ == "__main__":
    # Must be first: prevents a frozen exe from re-launching itself if anything uses multiprocessing.
    multiprocessing.freeze_support()
    main()
