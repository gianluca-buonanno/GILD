"""Core tools registered at startup (feature modules add their own via manifest.tools)."""

from __future__ import annotations

from .base import Tool
from .fs import fs_tools
from .shell import shell_tools
from .web import web_tools


def build_core_tools() -> list[Tool]:
    return [*fs_tools(), *web_tools(), *shell_tools()]
