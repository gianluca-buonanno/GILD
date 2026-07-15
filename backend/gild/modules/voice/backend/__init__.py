"""Voice module manifest — local speech-to-text for push-to-talk chat and meeting capture.

STT runs on-device (faster-whisper); TTS is browser-side with local OS voices. Nothing audio-related
touches the network, so requires_network=False (the first model download is the only exception, and
behaves like an Ollama/Cookbook pull).
"""

from __future__ import annotations

from gild.kernel.types import ModuleManifest, NavItem

from .router import router

MANIFEST = ModuleManifest(
    id="voice",
    title="Voice",
    router=router,
    nav=NavItem(
        title="Voice",
        icon="mic",
        route="/voice",
        group="Workspace",
        order=44,
        requires_network=False,
    ),
)
