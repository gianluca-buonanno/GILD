"""Outbound HTTP with a privacy kill-switch.

A single shared httpx.AsyncClient is the ONLY way GILD talks to the network. When offline
("Local only") mode is on, any request to a non-loopback host is refused before it leaves the
machine — the privacy guarantee is a mechanism, not a promise. Loopback (Ollama, llama.cpp)
is always allowed.

State (offline + locked) is authoritative here on the server and is persisted by the kernel
network routes, so the mode survives restarts and the client cannot bypass it.
"""

from __future__ import annotations

import ipaddress

import httpx

_LOOPBACK_NAMES = {"localhost"}
_offline = False
_locked = False


def set_offline(value: bool) -> None:
    global _offline
    _offline = bool(value)


def get_offline() -> bool:
    return _offline


def set_locked(value: bool) -> None:
    global _locked
    _locked = bool(value)


def get_locked() -> bool:
    return _locked


def is_loopback(host: str | None) -> bool:
    if not host:
        return False
    if host in _LOOPBACK_NAMES:
        return True
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


class OfflineBlockedError(RuntimeError):
    """Raised when the offline kill-switch blocks a non-loopback request."""


def guard_host(host: str | None) -> None:
    """Raise if offline mode forbids reaching this host. Testable without a live request."""
    if _offline and not is_loopback(host):
        raise OfflineBlockedError(
            f"Local-only mode is on — blocked outbound request to '{host}'."
        )


async def _guard(request: httpx.Request) -> None:
    guard_host(request.url.host)


def make_client() -> httpx.AsyncClient:
    # read=None => no read timeout, required for long token streams.
    timeout = httpx.Timeout(connect=10.0, read=None, write=30.0, pool=10.0)
    return httpx.AsyncClient(timeout=timeout, event_hooks={"request": [_guard]})
