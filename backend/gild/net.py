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

from . import redact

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


class RedactionBlockedError(RuntimeError):
    """Raised when the redaction firewall (block mode) stops an outbound request with sensitive data."""


async def _redact_request(request: httpx.Request) -> httpx.Request:
    """Scan + redact an OUTBOUND (non-loopback) request's URL query and body before it is sent."""
    events: list = []
    blocked = False

    new_url = request.url
    q = request.url.query.decode("utf-8", "replace") if request.url.query else ""
    if q:
        nq, ev, blk = redact.process_query(q)
        events += ev
        blocked = blocked or blk
        if nq != q:
            new_url = request.url.copy_with(query=nq.encode("utf-8"))

    body = await request.aread()
    new_body = body
    if body:
        ctype = request.headers.get("content-type", "")
        text = body.decode("utf-8", "replace")
        if "x-www-form-urlencoded" in ctype:
            nt, ev, blk = redact.process_query(text)
        else:
            nt, ev, blk = redact.process_text(text)
        events += ev
        blocked = blocked or blk
        if nt != text:
            new_body = nt.encode("utf-8")

    if blocked:
        redact.record_event(request.url.host, "block", events)
        raise RedactionBlockedError(
            f"Redaction firewall blocked an outbound request to '{request.url.host}' — sensitive data detected."
        )
    redact.record_event(request.url.host, redact.mode(), events)

    if new_url is request.url and new_body is body:
        return request
    headers = [(k, v) for (k, v) in request.headers.raw if k.lower() not in (b"content-length", b"transfer-encoding")]
    return httpx.Request(
        request.method, new_url, headers=headers, content=new_body, extensions=request.extensions
    )


class RedactTransport(httpx.AsyncBaseTransport):
    """Wraps the default transport; redacts non-loopback egress when the firewall is on.

    Runs AFTER the _guard request hook (so offline blocking is unchanged) and NEVER touches
    loopback (local Ollama) — those requests pass through byte-for-byte.
    """

    def __init__(self, inner: httpx.AsyncBaseTransport) -> None:
        self._inner = inner

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        if redact.enabled() and not is_loopback(request.url.host):
            request = await _redact_request(request)
        return await self._inner.handle_async_request(request)

    async def aclose(self) -> None:
        await self._inner.aclose()


def make_client() -> httpx.AsyncClient:
    # read=None => no read timeout, required for long token streams.
    timeout = httpx.Timeout(connect=10.0, read=None, write=30.0, pool=10.0)
    return httpx.AsyncClient(
        timeout=timeout,
        event_hooks={"request": [_guard]},
        transport=RedactTransport(httpx.AsyncHTTPTransport()),
    )
