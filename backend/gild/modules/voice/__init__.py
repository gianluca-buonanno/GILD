"""Voice module — local speech-to-text (Whisper) for push-to-talk chat and meeting/lecture capture.

Audio is transcribed on-device via faster-whisper and never leaves the machine (mirrors Screen Sage's
loopback-only vision). Text-to-speech ("spoken answers") is done in the browser with local OS voices.
"""
