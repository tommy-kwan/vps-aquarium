from __future__ import annotations

import asyncio
import hmac
import json
import logging
import time
from contextlib import asynccontextmanager
from pathlib import Path
from typing import AsyncGenerator

from fastapi import FastAPI, Header, HTTPException, Query
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles

from backend.collector import DockerProxyCollector
from backend.config import settings
from backend.mapping import compute_appearance
from backend.mock_data import MockDataGenerator
from backend.models import NicknameUpdate, TankSnapshot
from backend.storage import AquariumStorage

logger = logging.getLogger(__name__)


class AquariumState:
    def __init__(self) -> None:
        self.storage = AquariumStorage(
            db_path=settings.db_path,
            retention_hours=settings.history_retention_hours,
        )
        self.mock = MockDataGenerator(count=settings.mock_container_count)
        self.collector = DockerProxyCollector(settings.docker_proxy_url)
        self.latest: TankSnapshot | None = None
        self.last_update_at: float = 0.0
        self._last_history_at: float = 0.0
        self._last_prune_at: float = 0.0
        self._stop_event = asyncio.Event()

    def init_data(self) -> None:
        if settings.mode == "mock":
            # Seed 24h of history only if empty so restarts stay fast
            if not self.storage.get_timeline_buckets(window_seconds=86400, bucket_seconds=600):
                self.mock.seed_history(self.storage, hours=24, step_seconds=600)
            self.latest = self.mock.snapshot(fish_meta=self.storage.get_all_fish_meta())
            self.last_update_at = self.latest.timestamp

    def current_snapshot(self) -> TankSnapshot:
        if self.latest is None:
            raise HTTPException(status_code=503, detail="No aquarium data collected yet.")
        now = time.time()
        stale = (now - self.last_update_at) > settings.stale_after_seconds
        meta = self.storage.get_all_fish_meta()
        for c in self.latest.containers:
            m = meta.get(c.name)
            if m:
                c.nickname = m["nickname"]
                c.favorite = m["favorite"]
        return self.latest.model_copy(update={"stale": stale})

    def record_snapshot(self, snap: TankSnapshot) -> None:
        self.latest = snap
        self.last_update_at = snap.timestamp
        if snap.timestamp - self._last_history_at >= 10.0:
            self.storage.record_samples(snap.timestamp, snap.containers)
            self._last_history_at = snap.timestamp
        if snap.timestamp - self._last_prune_at >= 600.0:
            self.storage.prune_old_samples(snap.timestamp)
            self._last_prune_at = snap.timestamp

    async def poll_loop(self) -> None:
        interval = max(1.0, settings.poll_interval_seconds)
        while not self._stop_event.is_set():
            try:
                if settings.mode == "mock":
                    snap = self.mock.snapshot(fish_meta=self.storage.get_all_fish_meta())
                    self.record_snapshot(snap)
                elif settings.mode == "proxy":
                    snap = await self.collector.collect(fish_meta=self.storage.get_all_fish_meta())
                    self.record_snapshot(snap)
            except Exception as exc:
                # Keep last known snapshot so UI flips to stale-data warning after 30s
                logger.warning("Collector poll failed (mode=%s): %s", settings.mode, exc)
            try:
                await asyncio.wait_for(self._stop_event.wait(), timeout=interval)
            except asyncio.TimeoutError:
                continue

    def stop(self) -> None:
        self._stop_event.set()
        self.storage.close()


state = AquariumState()


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncGenerator[None, None]:
    state.init_data()
    task = asyncio.create_task(state.poll_loop())
    try:
        yield
    finally:
        state.stop()
        task.cancel()
        try:
            await task
        except asyncio.CancelledError:
            pass


app = FastAPI(title="VPS Aquarium", version="0.1.0", lifespan=lifespan)


@app.get("/healthz")
async def healthz() -> dict:
    return {
        "ok": True,
        "mode": settings.mode,
        "has_data": state.latest is not None,
    }


@app.get("/api/snapshot", response_model=TankSnapshot)
async def get_snapshot() -> TankSnapshot:
    return state.current_snapshot()


@app.get("/api/stream")
async def stream_snapshots() -> StreamingResponse:
    async def event_gen() -> AsyncGenerator[str, None]:
        while True:
            if state.latest is not None:
                payload = state.current_snapshot().model_dump_json()
                yield f"data: {payload}\n\n"
            await asyncio.sleep(1.0)  # Throttled to at most 1 update/second

    return StreamingResponse(
        event_gen(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@app.get("/api/history/{container_id}")
async def get_history(
    container_id: str,
    window: int = Query(default=3600, ge=60, le=86400),
) -> dict:
    points = state.storage.get_history(container_id, window_seconds=window)
    return {"container_id": container_id, "window_seconds": window, "points": [p.model_dump() for p in points]}


@app.get("/api/timeline")
async def get_timeline(
    window: int = Query(default=86400, ge=300, le=86400),
    bucket: int = Query(default=600, ge=60, le=3600),
) -> dict:
    buckets = state.storage.get_timeline_buckets(window_seconds=window, bucket_seconds=bucket)
    return {"window_seconds": window, "bucket_seconds": bucket, "buckets": buckets}


@app.post("/api/fish/{container_name}/meta")
async def update_fish_meta(container_name: str, body: NicknameUpdate) -> dict:
    meta = state.storage.set_fish_meta(
        container_name=container_name,
        nickname=body.nickname,
        favorite=body.favorite,
    )
    return {"container_name": container_name, **meta}


@app.post("/api/ingest")
async def ingest_snapshot(
    snapshot: TankSnapshot,
    authorization: str | None = Header(default=None),
) -> dict:
    """Optional endpoint for push-mode host collector with shared bearer token."""
    if settings.mode != "push":
        raise HTTPException(status_code=403, detail="Push mode is disabled.")
    if not settings.push_token:
        raise HTTPException(status_code=503, detail="Push token not configured.")
    expected = f"Bearer {settings.push_token}"
    if not authorization or not hmac.compare_digest(authorization, expected):
        raise HTTPException(status_code=401, detail="Invalid bearer token.")

    for c in snapshot.containers:
        c.appearance = compute_appearance(c)
    snap = snapshot.model_copy(update={"source": "push", "stale": False})
    state.record_snapshot(snap)
    return {"ok": True, "count": len(snap.containers)}


# Serve built Vite frontend if present
_static_path = Path(settings.static_dir)
if _static_path.is_dir():
    assets_dir = _static_path / "assets"
    if assets_dir.is_dir():
        app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")

    @app.get("/{full_path:path}")
    async def serve_spa(full_path: str) -> FileResponse:
        candidate = (_static_path / full_path).resolve()
        if full_path and candidate.is_file() and candidate.is_relative_to(_static_path.resolve()):
            return FileResponse(candidate)
        return FileResponse(_static_path / "index.html")
