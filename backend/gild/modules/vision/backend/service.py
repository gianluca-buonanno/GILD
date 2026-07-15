"""Screen Sage — local vision copilot service.

Takes a single cropped image (base64 PNG) the user lassoed in the browser and streams a LOCAL
vision model's answer. By construction it only ever uses the loopback Ollama provider — screen
pixels are never sent to a remote provider, and (Ollama being loopback) never touch the network
at all. It therefore works fully offline and is untouched by the offline kill-switch / redaction
firewall.
"""

from __future__ import annotations

import re
from collections.abc import AsyncIterator
from typing import Any

from gild import vision_models as vmodels
from gild.log import get_logger
from gild.providers.base import ChatMessage, ChatRequest
from gild.streaming.schema import DoneFrame, ErrorFrame, Frame

log = get_logger("gild.vision")

_B64_RE = re.compile(r"^[A-Za-z0-9+/]+={0,2}$")

_SYSTEM = (
    "You are Screen Sage, a careful on-device vision assistant. You can see only the single "
    "cropped screenshot the user shares — nothing else on their screen. Base every answer strictly "
    "on what is visible in that image; if something is not shown, say so rather than guessing."
)

# mode -> (label, instruction placed in the user turn)
_MODES: dict[str, tuple[str, str]] = {
    "describe": (
        "Describe",
        "Describe what is shown in this image in clear, complete detail.",
    ),
    "ocr": (
        "Read text",
        "Transcribe every piece of text visible in this image exactly as it appears, preserving "
        "line breaks and reading order. Output only the transcribed text — no commentary, no code fences.",
    ),
    "explain": (
        "Explain",
        "This is a screenshot — it may be code, an error message, a chart, a diagram, a form, or a UI. "
        "Explain what it shows in plain language. If it contains code or an error, identify the problem "
        "and give a concrete fix.",
    ),
    "ask": ("Ask", ""),
}


def _strip_data_url(b64: str) -> str:
    if b64.startswith("data:"):
        comma = b64.find(",")
        if comma != -1:
            return b64[comma + 1 :]
    return b64


def _ollama(app: Any):
    # LOCAL-ONLY by construction: Screen Sage must never send screen pixels to a remote provider.
    return app.state.providers.get("ollama")


async def vision_models(app: Any) -> list[dict]:
    """Installed vision-capable models, strongest first (shared ranking with Documents OCR)."""
    return await vmodels.list_vision(_ollama(app))


def _build_messages(mode: str, prompt: str, image_b64: str) -> list[ChatMessage]:
    _label, instruction = _MODES.get(mode, _MODES["describe"])
    user_prompt = (prompt or "").strip()
    if mode == "ask":
        text = user_prompt or "What does this image show?"
    else:
        text = instruction
        if user_prompt:
            text = f"{instruction}\n\nAlso address: {user_prompt}"
    return [
        ChatMessage(role="system", content=_SYSTEM),
        ChatMessage(role="user", content=text, images=[image_b64]),
    ]


async def run_vision(
    app: Any, image: str, prompt: str, mode: str, model: str | None
) -> AsyncIterator[Frame]:
    provider = _ollama(app)
    if provider is None:
        yield ErrorFrame(
            message="Ollama isn't available. Screen Sage runs vision models locally via Ollama.",
            code="no_provider",
        )
        return

    img = _strip_data_url(image or "").strip()
    if not img:
        yield ErrorFrame(message="No image was captured — draw a box first.", code="no_image")
        return
    if len(img) % 4 != 0 or not _B64_RE.match(img):
        yield ErrorFrame(
            message="The selected image couldn't be read (invalid image data). Try capturing again.",
            code="bad_image",
        )
        return

    # Explicit pick → just that model; auto → the ranked list, falling back past any that won't load.
    candidates = [model] if model else [v["id"] for v in await vmodels.list_vision(provider)]
    if not candidates:
        yield ErrorFrame(
            message="No vision model is installed. Pull one in the “Get Models” tab "
            "(qwen2.5-vl recommended), then try again.",
            code="no_vision_model",
        )
        return

    messages = _build_messages(mode, prompt, img)
    last_err = ""
    for chosen in candidates:
        got_token = False
        err_msg = None
        try:
            async for frame in provider.chat_stream(
                ChatRequest(model=chosen, messages=messages, options={})
            ):
                if frame.type == "error":
                    err_msg = getattr(frame, "message", "")
                    break
                if frame.type == "token":
                    got_token = True
                yield frame
        except Exception as exc:  # noqa: BLE001
            err_msg = str(exc)
        if err_msg and not got_token and _is_load_error(err_msg):
            vmodels.mark_broken(chosen)  # broken model, nothing emitted yet — try the next one
            last_err = err_msg
            continue
        if err_msg:
            yield ErrorFrame(message=f"Vision request failed: {err_msg}", code="provider")
            return
        yield DoneFrame(model=chosen)
        return

    yield ErrorFrame(
        message="No installed vision model could load. Pull qwen2.5-vl in “Get Models” "
        "(llama3.2-vision needs a newer Ollama version).",
        code="no_vision_model",
    )


# ── OCR (used by Documents ingestion for images + scanned PDFs) ───────────────
# Small vision models (e.g. moondream) return NOTHING when given a system message + an elaborate
# instruction — keep OCR to a single plain user turn so it works across every VLM.
_OCR_TEXT = "Transcribe all the text in this image exactly as it appears, preserving reading order."
_OCR_DESCRIBE = (
    "Read and transcribe all the text in this image. If there is little or no text, instead briefly "
    "describe what the image shows."
)


# Ollama messages that mean "this model can't run here" — we mark such models broken and fall back.
_LOAD_ERR = ("loading model", "unknown model architecture", "terminated", "unable to load", "no such model")


def _is_load_error(msg: str) -> bool:
    m = (msg or "").lower()
    return any(s in m for s in _LOAD_ERR)


async def ocr_image(app: Any, image_b64: str, model: str | None = None, describe_fallback: bool = True) -> str:
    """Non-streamed OCR: transcribed text (or a description) for one image. '' on failure.
    Tries the ranked vision models in turn, skipping any that fail to load in this Ollama."""
    provider = _ollama(app)
    if provider is None:
        return ""
    img = _strip_data_url(image_b64 or "").strip()
    if not img:
        return ""
    instruction = _OCR_DESCRIBE if describe_fallback else _OCR_TEXT
    candidates = [model] if model else [v["id"] for v in await vmodels.list_vision(provider)]
    for chosen in candidates:
        req = ChatRequest(
            model=chosen,
            # No system message + a plain instruction — maximises compatibility with small VLMs.
            messages=[ChatMessage(role="user", content=instruction, images=[img])],
            options={"temperature": 0},
        )
        acc: list[str] = []
        load_err = False
        try:
            async for frame in provider.chat_stream(req):
                if frame.type == "token":
                    acc.append(frame.content)
                elif frame.type == "error":
                    msg = getattr(frame, "message", "")
                    if _is_load_error(msg):
                        load_err = True
                        vmodels.mark_broken(chosen)
                        log.warning("vision model %s won't load, trying next: %s", chosen, msg[:120])
                    else:
                        log.warning("vision OCR error (%s): %s", chosen, msg)
                    break
        except Exception as exc:  # noqa: BLE001 — OCR is best-effort
            log.warning("vision OCR failed (%s): %s", chosen, exc)
            continue
        if load_err:
            continue
        text = "".join(acc).strip()
        if text:
            return text
        # the model ran but returned nothing (weak model choked on this image) — try the next one
    return ""
