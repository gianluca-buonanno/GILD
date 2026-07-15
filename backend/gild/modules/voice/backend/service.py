"""Voice service: local Whisper speech-to-text + AI meeting-note synthesis.

STT runs fully on-device via faster-whisper (CTranslate2). The model is lazy-loaded once and cached
for the process — the first transcription pays the load cost, the rest are fast. Audio arrives as a
16 kHz mono PCM WAV from the browser; we decode it with the stdlib `wave` module (no ffmpeg needed)
into a float32 array and hand it straight to Whisper.
"""

from __future__ import annotations

import io
import wave
from collections.abc import AsyncIterator
from typing import Any

import numpy as np
from starlette.concurrency import run_in_threadpool

from gild.config import get_settings
from gild.db.settings import get_setting, set_setting
from gild.log import get_logger
from gild.providers.base import ChatMessage, ChatRequest

log = get_logger("gild.voice")
settings = get_settings()

# Curated menu of Whisper sizes (English-only `.en` variants are more accurate for English; the
# plain names are multilingual). Bigger = better + slower + larger download.
STT_MODELS: list[dict] = [
    {"id": "tiny.en", "label": "Tiny · English (fastest)", "size_mb": 75},
    {"id": "base.en", "label": "Base · English (recommended)", "size_mb": 145},
    {"id": "small.en", "label": "Small · English (accurate)", "size_mb": 484},
    {"id": "base", "label": "Base · Multilingual", "size_mb": 145},
    {"id": "small", "label": "Small · Multilingual", "size_mb": 484},
    {"id": "medium", "label": "Medium · Multilingual (slow)", "size_mb": 1530},
]
DEFAULT_STT = "base.en"
_STT_SETTING = "voice.stt_model"

# Process-wide cached model (loading is ~seconds; reuse across requests).
_model: Any = None
_model_name: str | None = None


def stt_installed() -> bool:
    try:
        import faster_whisper  # noqa: F401

        return True
    except Exception:  # noqa: BLE001
        return False


def _load_model(name: str) -> Any:
    """Load (and cache) a WhisperModel. CPU int8 is the robust default — fast enough for real-time
    on a modern CPU and free of the CUDA/cuDNN setup a GPU path would require."""
    global _model, _model_name
    if _model is not None and _model_name == name:
        return _model
    from faster_whisper import WhisperModel

    log.info("loading whisper model %s (cpu/int8)…", name)
    _model = WhisperModel(name, device="cpu", compute_type="int8")
    _model_name = name
    return _model


async def status() -> dict:
    name = await get_setting(_STT_SETTING, DEFAULT_STT)
    return {
        "installed": stt_installed(),
        "model": name,
        "loaded": _model_name,
        "models": STT_MODELS,
    }


async def set_model(name: str) -> dict:
    valid = {m["id"] for m in STT_MODELS}
    if name not in valid:
        name = DEFAULT_STT
    await set_setting(_STT_SETTING, name)
    return {"model": name}


async def warm() -> dict:
    """Pre-load the current model so the first real transcription is instant. Best-effort."""
    name = await get_setting(_STT_SETTING, DEFAULT_STT)
    if not stt_installed():
        return {"ok": False, "error": "whisper not installed"}
    try:
        await run_in_threadpool(_load_model, name)
        return {"ok": True, "model": name}
    except Exception as exc:  # noqa: BLE001
        log.warning("whisper warm-up failed: %s", exc)
        return {"ok": False, "error": str(exc)}


def _wav_to_float32(data: bytes) -> np.ndarray:
    """Decode a PCM WAV blob to mono float32 @ 16 kHz (Whisper's expected input)."""
    with wave.open(io.BytesIO(data), "rb") as w:
        ch = w.getnchannels()
        sw = w.getsampwidth()
        fr = w.getframerate()
        raw = w.readframes(w.getnframes())
    if not raw:
        return np.zeros(0, dtype=np.float32)
    if sw == 2:
        audio = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    elif sw == 4:
        audio = np.frombuffer(raw, dtype=np.int32).astype(np.float32) / 2147483648.0
    elif sw == 1:  # 8-bit is unsigned
        audio = (np.frombuffer(raw, dtype=np.uint8).astype(np.float32) - 128.0) / 128.0
    else:
        audio = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    if ch > 1:
        audio = audio.reshape(-1, ch).mean(axis=1)
    if fr != 16000 and audio.size:
        tgt = int(round(audio.size * 16000 / fr))
        if tgt > 0:
            audio = np.interp(
                np.linspace(0, audio.size, tgt, endpoint=False), np.arange(audio.size), audio
            ).astype(np.float32)
    return np.ascontiguousarray(audio, dtype=np.float32)


async def transcribe(data: bytes, model_name: str | None = None) -> dict:
    """Transcribe one WAV blob. Returns {text, language}. '' text on silence/failure."""
    if not stt_installed():
        return {"text": "", "language": None, "error": "whisper_not_installed"}
    try:
        audio = _wav_to_float32(data)
    except Exception as exc:  # noqa: BLE001
        log.warning("bad audio for transcription: %s", exc)
        return {"text": "", "language": None, "error": "bad_audio"}
    if audio.size < 1600:  # < 0.1s — nothing to do
        return {"text": "", "language": None}
    name = model_name or await get_setting(_STT_SETTING, DEFAULT_STT)

    def _run() -> tuple[str, str | None]:
        model = _load_model(name)
        segments, info = model.transcribe(audio, beam_size=1, language=None if "en" not in name else "en")
        parts: list[str] = []
        for s in segments:
            # Drop segments Whisper flags as non-speech — avoids silence hallucinations ("Thank you.")
            if getattr(s, "no_speech_prob", 0.0) > 0.6:
                continue
            t = s.text.strip()
            if t:
                parts.append(t)
        return " ".join(parts).strip(), getattr(info, "language", None)

    try:
        text, lang = await run_in_threadpool(_run)
    except Exception as exc:  # noqa: BLE001
        log.warning("transcription failed (%s): %s", name, exc)
        return {"text": "", "language": None, "error": "transcribe_failed"}
    return {"text": text, "language": lang}


# ── AI meeting/lecture notes from a transcript ────────────────────────────────
NOTES_SYS = (
    "You are an expert meeting and lecture notetaker. Turn the raw (auto-transcribed, possibly "
    "imperfect) transcript into clean, well-structured Markdown notes. Use these sections, omitting "
    "any that don't apply:\n"
    "## Summary — 2–4 sentences.\n"
    "## Key points — concise bullets.\n"
    "## Decisions — what was decided.\n"
    "## Action items — GitHub task-list items: every line must start literally with '- [ ] ', then "
    "the task, then ' — owner' if a person was named. Example line:\n"
    "- [ ] Finish load testing by Friday — Priya\n"
    "## Questions & follow-ups — open threads.\n"
    "Be faithful to the transcript and do not invent facts. Do NOT wrap checkboxes in backticks or "
    "code formatting. Output ONLY the Markdown notes — no preamble, no code fences."
)


def _notes_input(transcript: str, budget: int = 16000) -> str:
    t = (transcript or "").strip()
    if len(t) <= budget:
        return t
    head = int(budget * 0.6)
    tail = budget - head - 12
    return f"{t[:head]}\n\n[…]\n\n{t[-tail:]}"


async def notes_stream(app: Any, transcript: str, title: str = "") -> AsyncIterator[dict]:
    if not (transcript or "").strip():
        yield {"type": "token", "content": "Nothing was transcribed."}
        yield {"type": "done"}
        return
    provider = app.state.providers.get("ollama") or app.state.providers.default()
    if provider is None:
        yield {"type": "error", "message": "No model provider available."}
        return
    header = f"MEETING TITLE: {title}\n\n" if title.strip() else ""
    req = ChatRequest(
        model=settings.default_model,
        messages=[
            ChatMessage(role="system", content=NOTES_SYS),
            ChatMessage(role="user", content=f"{header}TRANSCRIPT:\n{_notes_input(transcript)}"),
        ],
        options={"temperature": 0.3},
    )
    async for frame in provider.chat_stream(req):
        if frame.type == "token":
            yield {"type": "token", "content": frame.content}
        elif frame.type == "error":
            yield {"type": "error", "message": frame.message}
            return
    yield {"type": "done"}
