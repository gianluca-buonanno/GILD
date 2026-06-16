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
