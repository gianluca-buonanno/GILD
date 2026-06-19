"""Live system telemetry: GPU(s) via pynvml (nvidia-smi fallback), CPU/RAM via psutil.

Designed for fast repeated polling: NVML is initialized once and the handle reused, and
psutil.cpu_percent uses the non-blocking (interval=None) form, primed at import.
"""

from __future__ import annotations

import platform
import shutil
import subprocess
import sys

_NO_WINDOW = 0x08000000 if sys.platform == "win32" else 0
_nvml = {"init": False, "ok": False}
_cpu_name_cache: str | None = None

try:  # prime the non-blocking cpu_percent reference so the first poll isn't 0.0
    import psutil as _psutil

    _psutil.cpu_percent(interval=None)
except Exception:  # pragma: no cover
    pass


def _ensure_nvml() -> bool:
    if _nvml["init"]:
        return _nvml["ok"]
    _nvml["init"] = True
    try:
        import pynvml

        pynvml.nvmlInit()
        _nvml["ok"] = True
    except Exception:
        _nvml["ok"] = False
    return _nvml["ok"]


def _gpus_pynvml() -> list[dict]:
    try:
        import pynvml
    except ImportError:
        return []
    if not _ensure_nvml():
        return []
    out: list[dict] = []
    try:
        for i in range(pynvml.nvmlDeviceGetCount()):
            h = pynvml.nvmlDeviceGetHandleByIndex(i)
            mem = pynvml.nvmlDeviceGetMemoryInfo(h)
            name = pynvml.nvmlDeviceGetName(h)
            if isinstance(name, bytes):
                name = name.decode("utf-8", "replace")

            def _try(fn):
                try:
                    return fn()
                except Exception:
                    return None

            util_obj = _try(lambda: pynvml.nvmlDeviceGetUtilizationRates(h))
            temp = _try(lambda: pynvml.nvmlDeviceGetTemperature(h, pynvml.NVML_TEMPERATURE_GPU))
            power = _try(lambda: pynvml.nvmlDeviceGetPowerUsage(h))
            plimit = _try(lambda: pynvml.nvmlDeviceGetEnforcedPowerLimit(h))
            out.append(
                {
                    "name": name,
                    "util_pct": util_obj.gpu if util_obj is not None else None,
                    "vram_used_mib": mem.used // (1024 * 1024),
                    "vram_total_mib": mem.total // (1024 * 1024),
                    "temp_c": temp,
                    "power_w": round(power / 1000.0, 1) if power is not None else None,
                    "power_limit_w": round(plimit / 1000.0, 1) if plimit is not None else None,
                }
            )
    except Exception:
        return out
    return out


def _num(s: str) -> float | None:
    try:
        return float(s)
    except ValueError:
        return None


def _gpus_smi() -> list[dict]:
    smi = shutil.which("nvidia-smi")
    if not smi:
        return []
    q = "name,utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw,power.limit"
    try:
        r = subprocess.run(
            [smi, f"--query-gpu={q}", "--format=csv,noheader,nounits"],
            capture_output=True,
            text=True,
            timeout=6,
            creationflags=_NO_WINDOW,
        )
    except (OSError, subprocess.SubprocessError):
        return []
    if r.returncode != 0:
        return []
    out: list[dict] = []
    for line in r.stdout.strip().splitlines():
        p = [x.strip() for x in line.split(",")]
        if len(p) < 5:
            continue
        out.append(
            {
                "name": p[0],
                "util_pct": int(_num(p[1])) if _num(p[1]) is not None else None,
                "vram_used_mib": int(_num(p[2])) if _num(p[2]) is not None else None,
                "vram_total_mib": int(_num(p[3])) if _num(p[3]) is not None else None,
                "temp_c": int(_num(p[4])) if _num(p[4]) is not None else None,
                "power_w": _num(p[5]) if len(p) > 5 else None,
                "power_limit_w": _num(p[6]) if len(p) > 6 else None,
            }
        )
    return out


def _cpu_name() -> str:
    global _cpu_name_cache
    if _cpu_name_cache is not None:
        return _cpu_name_cache
    name = ""
    if sys.platform == "win32":
        try:
            import winreg

            key = winreg.OpenKey(
                winreg.HKEY_LOCAL_MACHINE, r"HARDWARE\DESCRIPTION\System\CentralProcessor\0"
            )
            value, _ = winreg.QueryValueEx(key, "ProcessorNameString")
            winreg.CloseKey(key)
            name = str(value).strip()
        except OSError:
            name = ""
    _cpu_name_cache = name or platform.processor() or platform.machine() or "CPU"
    return _cpu_name_cache


def system_stats() -> dict:
    import psutil

    vm = psutil.virtual_memory()
    gpus = _gpus_pynvml() or _gpus_smi()
    return {
        "cpu": {
            "name": _cpu_name(),
            "percent": round(psutil.cpu_percent(interval=None), 1),
            "cores": psutil.cpu_count(logical=True),
        },
        "ram": {
            "used_mib": (vm.total - vm.available) // (1024 * 1024),
            "total_mib": vm.total // (1024 * 1024),
            "percent": vm.percent,
        },
        "gpus": gpus,
    }
