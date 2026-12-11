"""Network kill-switch: enforcement (blocks non-loopback when offline) + lock semantics."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from gild import net


def test_guard_blocks_non_loopback_when_offline():
    net.set_offline(True)
    try:
        with pytest.raises(net.OfflineBlockedError):
            net.guard_host("example.com")
        with pytest.raises(net.OfflineBlockedError):
            net.guard_host("8.8.8.8")
        # Loopback is always allowed (Ollama, llama.cpp, the app itself).
        net.guard_host("127.0.0.1")
        net.guard_host("localhost")
        net.guard_host("::1")
    finally:
        net.set_offline(False)


def test_guard_allows_everything_when_online():
    net.set_offline(False)
    net.guard_host("example.com")  # must not raise


def test_network_lock_is_gone_and_mode_always_changeable():
    """The hold-to-lock gesture was removed.

    The failure mode being guarded is stranding: POST /network used to 409 while locked, so a
    leftover `network.locked = true` with no UI to clear it would freeze the switch forever.
    Startup now clears it, the endpoint is gone, and the mode must always be changeable.
    """
    from gild.main import app

    with TestClient(app) as client:
        # 404 or 405 — either way the route no longer accepts a lock request.
        assert client.post("/api/kernel/network/lock", json={"locked": True}).status_code in (404, 405)

        for want in (True, False):
            r = client.post("/api/kernel/network", json={"offline": want})
            assert r.status_code == 200, "the network mode must never be refused"
            assert r.json()["offline"] is want
        assert client.get("/api/kernel/network").json()["locked"] is False


def test_cors_allows_local_dev_origins_but_not_the_internet():
    """`next dev` advertises a LAN URL (http://10.0.0.113:3000) next to localhost. Opening that one
    used to load the page while every API call failed CORS — which reads as "the backend is down".
    The server binds loopback only, so permitting local origins costs nothing; foreign ones must
    still be refused."""
    from gild.main import app

    allowed = [
        "http://127.0.0.1:3000",
        "http://localhost:3000",
        "http://10.0.0.113:3000",  # the exact origin that broke
        "http://192.168.1.50:8000",
        "http://172.16.4.4:3000",
    ]
    refused = ["http://evil.example.com", "https://gild.example.com", "http://10.0.0.113.evil.com"]

    with TestClient(app) as client:
        for origin in allowed:
            r = client.get("/api/kernel/modules", headers={"Origin": origin})
            assert r.headers.get("access-control-allow-origin") == origin, f"{origin} should be allowed"
        for origin in refused:
            r = client.get("/api/kernel/modules", headers={"Origin": origin})
            assert "access-control-allow-origin" not in r.headers, f"{origin} must NOT be allowed"
