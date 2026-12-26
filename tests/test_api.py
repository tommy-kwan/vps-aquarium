"""API smoke tests for VPS Aquarium FastAPI backend."""

from fastapi.testclient import TestClient

from backend.main import app


def test_health_and_snapshot_endpoints() -> None:
    with TestClient(app) as client:
        hz = client.get("/healthz")
        assert hz.status_code == 200
        assert hz.json()["ok"] is True

        snap = client.get("/api/snapshot")
        assert snap.status_code == 200
        data = snap.json()
        assert data["source"] == "mock"
        assert data["totals"]["containers_total"] == 34
        assert len(data["containers"]) == 34
        assert data["totals"]["unhealthy_count"] >= 1
        assert data["totals"]["exited_count"] >= 1
        assert data["totals"]["restarting_count"] >= 1
        assert data["totals"]["total_memory_limit_bytes"] == 16 * 1024 * 1024 * 1024
        assert data["totals"]["total_memory_used_bytes"] <= data["totals"]["total_memory_limit_bytes"]

        # Whale exists and is unmistakably the biggest container
        by_mem = sorted(data["containers"], key=lambda c: c["memory_used_bytes"], reverse=True)
        assert by_mem[0]["name"] == "postgres-main"
        assert by_mem[0]["appearance"]["species"] == "whale"

        # History endpoint works
        hist = client.get("/api/history/c01?window=3600")
        assert hist.status_code == 200
        assert len(hist.json()["points"]) >= 1

        # Local nickname update works
        meta = client.post("/api/fish/postgres-main/meta", json={"nickname": "Wally", "favorite": True})
        assert meta.status_code == 200
        assert meta.json()["nickname"] == "Wally"
        assert meta.json()["favorite"] is True
