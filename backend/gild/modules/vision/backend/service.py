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

from gild.providers.base import ChatMessage, ChatRequest
from gild.streaming.schema import DoneFrame, ErrorFrame, Frame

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
    """Installed models that can accept images (Ollama /api/show capabilities; name-heuristic fallback)."""
    provider = _ollama(app)
    if provider is None:
        return []
    try:
        models = await provider.list_models()
    except Exception:
        return []
    out: list[dict] = []
    for mi in models:
        try:
            if await provider.supports_vision(mi.id):
                out.append({"id": mi.id, "name": mi.name})
        except Exception:
            continue
    return out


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

    chosen = model
    if not chosen:
        vms = await vision_models(app)
        chosen = vms[0]["id"] if vms else None
    if not chosen:
        yield ErrorFrame(
            message=(
                "No vision model is installed. Pull one in the “Get Models” tab "
                "(e.g. moondream or qwen2.5-vl), then try again."
            ),
            code="no_vision_model",
        )
        return

    try:
        req = ChatRequest(model=chosen, messages=_build_messages(mode, prompt, img), options={})
        async for frame in provider.chat_stream(req):
            yield frame
        yield DoneFrame(model=chosen)
    except Exception as exc:  # graceful mid-stream error, not a 500
        yield ErrorFrame(message=f"Vision request failed: {exc}", code="internal")
