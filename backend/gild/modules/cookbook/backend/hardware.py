"""Hardware probe: GPU(s) via nvidia-smi (pynvml fallback), CPU/RAM via psutil/winreg.

Parses nvidia-smi CSV (never the ASCII table). Uses CREATE_NO_WINDOW so probing never
flashes a console window. ``wmic`` is intentionally avoided (removed on Windows 11).
"""

from __future__ import annotations

import platform
import shutil
import subprocess
import sys

_NO_WINDOW = 0x08000000 if sys.platform == "win32" else 0


def _smi_gpus() -> list[dict]:
    smi = shutil.which("nvidia-smi")
    if not smi:
        return []
    query = "name,memory.total,memory.used,memory.free,driver_version,utilization.gpu"
    try:
        out = subprocess.run(
            [smi, f"--query-gpu={query}", "--format=csv,noheader,nounits"],
            capture_output=True,
            text=True,
            timeout=8,
            creationflags=_NO_WINDOW,
        )
    except (OSError, subprocess.SubprocessError):
        return []
    if out.returncode != 0:
        return []

    gpus: list[dict] = []
    for line in out.stdout.strip().splitlines():
        parts = [p.strip() for p in line.split(",")]
        if len(parts) < 5:
            continue
        try:
            gpus.append(
                {
                    "name": parts[0],
                    "vram_total_mib": int(float(parts[1])),
                    "vram_used_mib": int(float(parts[2])),
                    "vram_free_mib": int(float(parts[3])),
                    "driver": parts[4],
                    "util_pct": int(float(parts[5])) if len(parts) > 5 and parts[5] else None,
                    "source": "nvidia-smi",
                }
            )
        except ValueError:
            continue
    return gpus


def _pynvml_gpus() -> list[dict]:
    try:
        import pynvml
    except ImportError:
        return []
    gpus: list[dict] = []
    try:
        pynvml.nvmlInit()
        for i in range(pynvml.nvmlDeviceGetCount()):
            handle = pynvml.nvmlDeviceGetHandleByIndex(i)
            mem = pynvml.nvmlDeviceGetMemoryInfo(handle)
            name = pynvml.nvmlDeviceGetName(handle)
            if isinstance(name, bytes):
                name = name.decode("utf-8", "replace")
            gpus.append(
                {
                    "name": name,
                    "vram_total_mib": mem.total // (1024 * 1024),
                    "vram_used_mib": mem.used // (1024 * 1024),
                    "vram_free_mib": mem.free // (1024 * 1024),
                    "driver": None,
                    "util_pct": None,
                    "source": "pynvml",
                }
            )
    except Exception:
        return []
    finally:
        try:
            pynvml.nvmlShutdown()
        except Exception:
            pass
    return gpus


def _cpu_name() -> str:
    if sys.platform == "win32":
        try:
            import winreg

            key = winreg.OpenKey(
                winreg.HKEY_LOCAL_MACHINE,
                r"HARDWARE\DESCRIPTION\System\CentralProcessor\0",
            )
            value, _ = winreg.QueryValueEx(key, "ProcessorNameString")
            winreg.CloseKey(key)
            return str(value).strip()
        except OSError:
            pass
    return platform.processor() or platform.machine() or "Unknown CPU"


def probe() -> dict:
    import psutil

    vm = psutil.virtual_memory()
    gpus = _smi_gpus() or _pynvml_gpus()
    return {
        "gpus": gpus,
        "cpu": {
            "name": _cpu_name(),
            "cores_physical": psutil.cpu_count(logical=False),
            "cores_logical": psutil.cpu_count(logical=True),
        },
        "ram": {
            "total_mib": vm.total // (1024 * 1024),
            "available_mib": vm.available // (1024 * 1024),
        },
        "platform": platform.platform(),
    }
