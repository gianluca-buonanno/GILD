"""Voice module: WAV decoding for local STT + model/status settings."""

from __future__ import annotations

import io
import wave

import numpy as np

from gild.db.migrate import init_db
from gild.modules.voice.backend import service


def _make_wav(freq: int = 440, seconds: float = 0.5, rate: int = 16000, channels: int = 1) -> bytes:
    t = np.linspace(0, seconds, int(rate * seconds), endpoint=False)
    tone = (0.5 * np.sin(2 * np.pi * freq * t) * 32767).astype(np.int16)
    if channels == 2:
        tone = np.repeat(tone[:, None], 2, axis=1).reshape(-1)
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(channels)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(tone.tobytes())
    return buf.getvalue()


def test_wav_decode_mono_16k():
    audio = service._wav_to_float32(_make_wav(rate=16000, channels=1))
    assert audio.dtype == np.float32
    assert audio.ndim == 1
    assert 7500 <= audio.size <= 8500  # ~0.5s @ 16k
    assert float(np.abs(audio).max()) <= 1.0


def test_wav_decode_stereo_and_resample():
    # 44.1k stereo in → mono 16k out
    audio = service._wav_to_float32(_make_wav(rate=44100, channels=2, seconds=1.0))
    assert audio.ndim == 1
    assert 15000 <= audio.size <= 17000  # resampled to ~16k
    assert audio.dtype == np.float32


async def test_transcribe_bad_audio_is_safe():
    # Garbage bytes must not crash — transcribe() guards decoding and returns an error flag.
    out = await service.transcribe(b"not a wav file at all")
    assert out["text"] == "" and out.get("error") == "bad_audio"


async def test_status_and_set_model():
    await init_db()
    st = await service.status()
    assert st["installed"] is True
    assert any(m["id"] == service.DEFAULT_STT for m in st["models"])

    out = await service.set_model("small.en")
    assert out["model"] == "small.en"
    # invalid falls back to the default
    out2 = await service.set_model("not-a-model")
    assert out2["model"] == service.DEFAULT_STT
