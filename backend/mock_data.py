from __future__ import annotations

import math
import random
import time
from typing import Any

from backend.mapping import compute_appearance
from backend.models import ContainerSample, TankSnapshot, TankTotals

GB = 1024 * 1024 * 1024
MB = 1024 * 1024

# 34 realistic VPS containers matching a ~16 GB RAM host with Python apps & databases
_BASE_CONTAINERS: list[dict[str, Any]] = [
    # The unmistakable 3 GB whale
    {"id": "c01", "name": "postgres-main", "image": "postgres:16-alpine", "state": "running", "health": "healthy", "base_cpu": 18.0, "base_mem_mb": 3120, "limit_mb": 6144, "net_rx": 180_000, "net_tx": 240_000, "up": 86400 * 42},
    # Unhealthy fish (dizzy/upside-down)
    {"id": "c02", "name": "billing-worker", "image": "ghcr.io/vps/billing-worker:2.4", "state": "running", "health": "unhealthy", "base_cpu": 82.0, "base_mem_mb": 680, "limit_mb": 1024, "net_rx": 95_000, "net_tx": 120_000, "restarts": 4, "up": 86400 * 3},
    # Exited fish (grey, resting on the sand)
    {"id": "c03", "name": "legacy-importer", "image": "python:3.11-slim", "state": "exited", "health": "none", "base_cpu": 0.0, "base_mem_mb": 0, "limit_mb": 512, "net_rx": 0, "net_tx": 0, "up": 0},
    # Restarting fish (bouncing with restart counter)
    {"id": "c04", "name": "webhook-relay", "image": "ghcr.io/vps/webhook-relay:1.2", "state": "restarting", "health": "starting", "base_cpu": 28.0, "base_mem_mb": 210, "limit_mb": 512, "net_rx": 12_000, "net_tx": 18_000, "restarts": 12, "up": 45},
    # Busy Python apps
    {"id": "c05", "name": "accounting-api", "image": "ghcr.io/vps/accounting-api:3.1", "state": "running", "health": "healthy", "base_cpu": 44.0, "base_mem_mb": 890, "limit_mb": 2048, "net_rx": 140_000, "net_tx": 210_000, "up": 86400 * 14},
    {"id": "c06", "name": "sushiro-queue-bot", "image": "ghcr.io/vps/sushiro-queue:1.8", "state": "running", "health": "healthy", "base_cpu": 31.0, "base_mem_mb": 420, "limit_mb": 1024, "net_rx": 65_000, "net_tx": 48_000, "up": 86400 * 9},
    {"id": "c07", "name": "celery-beat", "image": "ghcr.io/vps/accounting-api:3.1", "state": "running", "health": "healthy", "base_cpu": 6.5, "base_mem_mb": 260, "limit_mb": 512, "net_rx": 8_000, "net_tx": 14_000, "up": 86400 * 14},
    {"id": "c08", "name": "celery-worker-1", "image": "ghcr.io/vps/accounting-api:3.1", "state": "running", "health": "healthy", "base_cpu": 52.0, "base_mem_mb": 740, "limit_mb": 1536, "net_rx": 88_000, "net_tx": 92_000, "up": 86400 * 14},
    {"id": "c09", "name": "celery-worker-2", "image": "ghcr.io/vps/accounting-api:3.1", "state": "running", "health": "healthy", "base_cpu": 36.0, "base_mem_mb": 690, "limit_mb": 1536, "net_rx": 72_000, "net_tx": 64_000, "up": 86400 * 14},
    # Databases & caches (mostly idle, sleeping near bottom)
    {"id": "c10", "name": "redis-shared", "image": "redis:7-alpine", "state": "running", "health": "healthy", "base_cpu": 2.4, "base_mem_mb": 540, "limit_mb": 1024, "net_rx": 42_000, "net_tx": 41_000, "up": 86400 * 61},
    {"id": "c11", "name": "postgres-analytics", "image": "postgres:16-alpine", "state": "running", "health": "healthy", "base_cpu": 1.2, "base_mem_mb": 1180, "limit_mb": 2048, "net_rx": 6_000, "net_tx": 5_000, "up": 86400 * 38},
    {"id": "c12", "name": "mariadb-archive", "image": "mariadb:11.4", "state": "running", "health": "healthy", "base_cpu": 0.6, "base_mem_mb": 610, "limit_mb": 1536, "net_rx": 1_200, "net_tx": 900, "up": 86400 * 89},
    {"id": "c13", "name": "qdrant-vectors", "image": "qdrant/qdrant:v1.12", "state": "running", "health": "healthy", "base_cpu": 1.8, "base_mem_mb": 920, "limit_mb": 2048, "net_rx": 3_400, "net_tx": 2_800, "up": 86400 * 21},
    {"id": "c14", "name": "minio-storage", "image": "minio/minio:latest", "state": "running", "health": "healthy", "base_cpu": 3.1, "base_mem_mb": 480, "limit_mb": 1024, "net_rx": 28_000, "net_tx": 34_000, "up": 86400 * 55},
    # Infra / reverse proxy / monitoring
    {"id": "c15", "name": "caddy-proxy", "image": "caddy:2.8-alpine", "state": "running", "health": "healthy", "base_cpu": 7.5, "base_mem_mb": 120, "limit_mb": 512, "net_rx": 310_000, "net_tx": 305_000, "up": 86400 * 73},
    {"id": "c16", "name": "tailscale-node", "image": "tailscale/tailscale:latest", "state": "running", "health": "healthy", "base_cpu": 1.5, "base_mem_mb": 64, "limit_mb": 256, "net_rx": 54_000, "net_tx": 52_000, "up": 86400 * 73},
    {"id": "c17", "name": "cloudflared-tunnel", "image": "cloudflare/cloudflared:latest", "state": "running", "health": "healthy", "base_cpu": 2.2, "base_mem_mb": 48, "limit_mb": 256, "net_rx": 62_000, "net_tx": 60_000, "up": 86400 * 30},
    {"id": "c18", "name": "uptime-kuma", "image": "louislam/uptime-kuma:1", "state": "running", "health": "healthy", "base_cpu": 4.2, "base_mem_mb": 195, "limit_mb": 512, "net_rx": 18_000, "net_tx": 12_000, "up": 86400 * 48},
    {"id": "c19", "name": "grafana-lite", "image": "grafana/grafana-oss:11", "state": "running", "health": "healthy", "base_cpu": 3.8, "base_mem_mb": 310, "limit_mb": 768, "net_rx": 14_000, "net_tx": 22_000, "up": 86400 * 48},
    {"id": "c20", "name": "victoria-metrics", "image": "victoriametrics/victoria-metrics:v1.106", "state": "running", "health": "healthy", "base_cpu": 9.4, "base_mem_mb": 430, "limit_mb": 1024, "net_rx": 45_000, "net_tx": 18_000, "up": 86400 * 48},
    # More Python microservices & sidecars
    {"id": "c21", "name": "invoice-ocr", "image": "ghcr.io/vps/invoice-ocr:1.5", "state": "running", "health": "healthy", "base_cpu": 14.0, "base_mem_mb": 520, "limit_mb": 1024, "net_rx": 16_000, "net_tx": 11_000, "up": 86400 * 11},
    {"id": "c22", "name": "pdf-renderer", "image": "ghcr.io/vps/pdf-renderer:2.0", "state": "running", "health": "healthy", "base_cpu": 22.0, "base_mem_mb": 390, "limit_mb": 1024, "net_rx": 19_000, "net_tx": 31_000, "up": 86400 * 7},
    {"id": "c23", "name": "telegram-notifier", "image": "python:3.12-alpine", "state": "running", "health": "healthy", "base_cpu": 0.9, "base_mem_mb": 58, "limit_mb": 256, "net_rx": 2_400, "net_tx": 2_100, "up": 86400 * 27},
    {"id": "c24", "name": "cron-scheduler", "image": "ghcr.io/vps/cron-jobs:1.1", "state": "running", "health": "healthy", "base_cpu": 0.5, "base_mem_mb": 72, "limit_mb": 256, "net_rx": 800, "net_tx": 600, "up": 86400 * 40},
    {"id": "c25", "name": "backup-restic", "image": "restic/restic:0.17", "state": "running", "health": "healthy", "base_cpu": 0.4, "base_mem_mb": 115, "limit_mb": 512, "net_rx": 500, "net_tx": 900, "up": 86400 * 19},
    {"id": "c26", "name": "sushiro-scraper", "image": "ghcr.io/vps/sushiro-scraper:1.4", "state": "running", "health": "healthy", "base_cpu": 16.0, "base_mem_mb": 280, "limit_mb": 768, "net_rx": 38_000, "net_tx": 15_000, "up": 86400 * 9},
    {"id": "c27", "name": "fx-rates-sync", "image": "python:3.12-slim", "state": "running", "health": "healthy", "base_cpu": 1.1, "base_mem_mb": 68, "limit_mb": 256, "net_rx": 4_200, "net_tx": 1_800, "up": 86400 * 31},
    {"id": "c28", "name": "email-digest", "image": "ghcr.io/vps/email-digest:0.9", "state": "running", "health": "healthy", "base_cpu": 0.3, "base_mem_mb": 84, "limit_mb": 256, "net_rx": 400, "net_tx": 300, "up": 86400 * 12},
    {"id": "c29", "name": "auth-gateway", "image": "ghcr.io/vps/auth-gateway:2.2", "state": "running", "health": "healthy", "base_cpu": 5.6, "base_mem_mb": 145, "limit_mb": 512, "net_rx": 24_000, "net_tx": 26_000, "up": 86400 * 33},
    {"id": "c30", "name": "notes-sync", "image": "ghcr.io/vps/notes-sync:1.0", "state": "running", "health": "healthy", "base_cpu": 0.8, "base_mem_mb": 92, "limit_mb": 256, "net_rx": 1_800, "net_tx": 2_200, "up": 86400 * 24},
    {"id": "c31", "name": "media-thumb", "image": "ghcr.io/vps/media-thumb:1.3", "state": "running", "health": "healthy", "base_cpu": 11.5, "base_mem_mb": 240, "limit_mb": 768, "net_rx": 21_000, "net_tx": 19_000, "up": 86400 * 6},
    {"id": "c32", "name": "sqlite-litestream", "image": "litestream/litestream:0.3", "state": "running", "health": "healthy", "base_cpu": 0.7, "base_mem_mb": 38, "limit_mb": 128, "net_rx": 2_100, "net_tx": 7_500, "up": 86400 * 50},
    {"id": "c33", "name": "rss-bridge", "image": "rssbridge/rss-bridge:latest", "state": "running", "health": "healthy", "base_cpu": 2.9, "base_mem_mb": 110, "limit_mb": 256, "net_rx": 14_500, "net_tx": 6_200, "up": 86400 * 16},
    {"id": "c34", "name": "docker-socket-proxy", "image": "tecnativa/docker-socket-proxy:0.3", "state": "running", "health": "healthy", "base_cpu": 0.4, "base_mem_mb": 24, "limit_mb": 128, "net_rx": 4_800, "net_tx": 4_800, "up": 86400 * 73},
]


class MockDataGenerator:
    """Generates deterministic, lively mock metrics for 34 fake Docker containers."""

    def __init__(self, count: int = 34, seed: int = 42) -> None:
        self._rng = random.Random(seed)
        self._start_time = time.time()
        self._specs = _BASE_CONTAINERS[: max(1, min(count, len(_BASE_CONTAINERS)))]

    def snapshot(
        self,
        now: float | None = None,
        fish_meta: dict[str, dict] | None = None,
    ) -> TankSnapshot:
        ts = now if now is not None else time.time()
        elapsed = ts - self._start_time
        meta = fish_meta or {}

        containers: list[ContainerSample] = []
        running = 0
        unhealthy = 0
        restarting = 0
        exited = 0
        total_cpu = 0.0
        total_mem = 0
        total_mem_limit = 0

        for idx, spec in enumerate(self._specs):
            phase = idx * 0.73 + elapsed * (0.25 + (idx % 5) * 0.08)
            wave = 0.85 + 0.3 * math.sin(phase)
            jitter = self._rng.uniform(0.92, 1.08)

            state = spec["state"]
            health = spec["health"]
            if state == "exited":
                cpu = 0.0
                mem_used = 0
                net_rx = 0.0
                net_tx = 0.0
                block_r = 0
                block_w = 0
                uptime = 0
            else:
                cpu = max(0.1, round(spec["base_cpu"] * wave * jitter, 2))
                mem_used = int(spec["base_mem_mb"] * MB * (0.97 + 0.06 * math.sin(phase * 0.3)))
                net_rx = max(0.0, round(spec["net_rx"] * (0.7 + 0.6 * abs(math.sin(phase * 0.8))), 1))
                net_tx = max(0.0, round(spec["net_tx"] * (0.7 + 0.6 * abs(math.cos(phase * 0.7))), 1))
                block_r = int(spec["base_mem_mb"] * 4096 * (1 + idx % 7))
                block_w = int(spec["base_mem_mb"] * 2048 * (1 + idx % 5))
                uptime = int(spec["up"] + max(0, elapsed))

            mem_limit = int(spec["limit_mb"] * MB)
            m = meta.get(spec["name"], {})

            sample = ContainerSample(
                id=spec["id"],
                name=spec["name"],
                image=spec["image"],
                state=state,
                health=health,
                status_text=(
                    f"Exited (1) 2 days ago"
                    if state == "exited"
                    else f"Restarting (1) {spec.get('restarts', 0)}x"
                    if state == "restarting"
                    else f"Up ({health})"
                ),
                cpu_percent=cpu,
                memory_used_bytes=mem_used,
                memory_limit_bytes=mem_limit,
                network_rx_bytes_per_sec=net_rx,
                network_tx_bytes_per_sec=net_tx,
                block_read_bytes=block_r,
                block_write_bytes=block_w,
                restart_count=int(spec.get("restarts", 0)),
                uptime_seconds=uptime,
                nickname=m.get("nickname"),
                favorite=bool(m.get("favorite", False)),
            )
            sample.appearance = compute_appearance(sample)
            containers.append(sample)

            if state == "running":
                running += 1
            elif state == "exited":
                exited += 1
            elif state == "restarting":
                restarting += 1
            if health == "unhealthy":
                unhealthy += 1
            total_cpu += cpu
            total_mem += mem_used
            total_mem_limit += mem_limit

        totals = TankTotals(
            containers_running=running,
            containers_total=len(containers),
            total_cpu_percent=round(total_cpu, 2),
            total_memory_used_bytes=total_mem,
            total_memory_limit_bytes=total_mem_limit,
            unhealthy_count=unhealthy,
            restarting_count=restarting,
            exited_count=exited,
        )
        return TankSnapshot(
            timestamp=ts,
            source="mock",
            stale=False,
            totals=totals,
            containers=containers,
        )

    def seed_history(self, storage: Any, hours: int = 24, step_seconds: int = 300) -> None:
        """Pre-populate SQLite with 24h of realistic history so sparklines & scrubber work immediately."""
        now = time.time()
        start = now - hours * 3600
        t = start
        while t <= now:
            snap = self.snapshot(now=t)
            storage.record_samples(t, snap.containers)
            t += step_seconds
