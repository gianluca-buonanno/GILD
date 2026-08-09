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


def test_lock_blocks_mode_change():
    from gild.main import app

    with TestClient(app) as client:
        client.post("/api/kernel/network/lock", json={"locked": False})  # baseline

        assert client.post("/api/kernel/network/lock", json={"locked": True}).json()["locked"] is True
        # While locked, changing the mode is refused server-side.
        assert client.post("/api/kernel/network", json={"offline": True}).status_code == 409

        # Unlock, then the change is accepted.
        client.post("/api/kernel/network/lock", json={"locked": False})
        ok = client.post("/api/kernel/network", json={"offline": True})
        assert ok.status_code == 200 and ok.json()["offline"] is True

        # Restore defaults so persisted state doesn't leak into other tests.
        client.post("/api/kernel/network", json={"offline": False})
        client.post("/api/kernel/network/lock", json={"locked": False})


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
