"""Voice module manifest — local speech-to-text for push-to-talk chat and meeting capture.

STT runs on-device (faster-whisper); TTS is browser-side with local OS voices. Nothing audio-related
touches the network, so requires_network=False (the first model download is the only exception, and
behaves like an Ollama/Cookbook pull).
"""

from __future__ import annotations

from gild.kernel.types import ModuleManifest

from .router import router

MANIFEST = ModuleManifest(
    id="voice",
    title="Voice",
    router=router,
    # Folded out of the sidebar: push-to-talk dictation lives on every input (MicButton) and
    # meeting capture is Workspace → Capture. The router still serves /api/m/voice/*.
    nav=None,
)
