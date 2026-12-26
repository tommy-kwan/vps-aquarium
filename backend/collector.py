from __future__ import annotations

import asyncio
import time
from datetime import datetime, timezone
from typing import Any

import httpx

from backend.mapping import compute_appearance
from backend.models import ContainerHealth, ContainerSample, ContainerState, TankSnapshot, TankTotals


def parse_cpu_percent(stats: dict[str, Any]) -> float:
    """Calculate CPU % from a Docker Engine /stats JSON payload."""
    cpu_stats = stats.get("cpu_stats") or {}
    precpu_stats = stats.get("precpu_stats") or {}

    cpu_total = (cpu_stats.get("cpu_usage") or {}).get("total_usage", 0)
    pre_total = (precpu_stats.get("cpu_usage") or {}).get("total_usage", 0)
    cpu_delta = cpu_total - pre_total

    system_total = cpu_stats.get("system_cpu_usage", 0)
    pre_system = precpu_stats.get("system_cpu_usage", 0)
    system_delta = system_total - pre_system

    if system_delta <= 0 or cpu_delta < 0:
        return 0.0

    online_cpus = cpu_stats.get("online_cpus") or len(
        (cpu_stats.get("cpu_usage") or {}).get("percpu_usage") or [1]
    )
    online_cpus = max(int(online_cpus), 1)
    return round((cpu_delta / system_delta) * online_cpus * 100.0, 2)


def parse_memory_bytes(stats: dict[str, Any]) -> tuple[int, int]:
    """Return (memory_used_bytes, memory_limit_bytes), subtracting inactive file cache when present."""
    mem = stats.get("memory_stats") or {}
    usage = int(mem.get("usage") or 0)
    limit = int(mem.get("limit") or 0)
    mem_detail = mem.get("stats") or {}
    cache = int(mem_detail.get("inactive_file") or mem_detail.get("cache") or 0)
    used = max(0, usage - cache)
    return used, limit


def parse_network_totals(stats: dict[str, Any]) -> tuple[int, int]:
    """Return cumulative (rx_bytes, tx_bytes) across all interfaces."""
    networks = stats.get("networks") or {}
    rx = 0
    tx = 0
    for iface in networks.values():
        if isinstance(iface, dict):
            rx += int(iface.get("rx_bytes") or 0)
            tx += int(iface.get("tx_bytes") or 0)
    return rx, tx


def parse_block_io(stats: dict[str, Any]) -> tuple[int | None, int | None]:
    """Return (read_bytes, write_bytes) from blkio_stats if available."""
    blkio = stats.get("blkio_stats") or {}
    entries = blkio.get("io_service_bytes_recursive")
    if not isinstance(entries, list) or not entries:
        return None, None
    read_bytes = 0
    write_bytes = 0
    for item in entries:
        op = str(item.get("op") or "").lower()
        val = int(item.get("value") or 0)
        if op == "read":
            read_bytes += val
        elif op == "write":
            write_bytes += val
    return read_bytes, write_bytes


def parse_health_from_status(status_text: str) -> ContainerHealth:
    low = status_text.lower()
    if "(unhealthy)" in low:
        return "unhealthy"
    if "(healthy)" in low:
        return "healthy"
    if "(health: starting)" in low:
        return "starting"
    return "none"


def normalize_state(raw_state: str) -> ContainerState:
    low = (raw_state or "").lower()
    if low in ("running", "exited", "restarting", "paused", "created", "dead"):
        return low  # type: ignore[return-value]
    return "exited"


def parse_uptime_seconds(started_at: str | None, now: float) -> int:
    if not started_at or started_at.startswith("0001-01-01"):
        return 0
    try:
        dt = datetime.fromisoformat(started_at.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return max(0, int(now - dt.timestamp()))
    except ValueError:
        return 0


def build_container_sample(
    summary: dict[str, Any],
    stats: dict[str, Any] | None = None,
    prev_net: tuple[int, int, float] | None = None,
    now: float | None = None,
    fish_meta: dict[str, dict] | None = None,
) -> tuple[ContainerSample, tuple[int, int, float] | None]:
    """Convert raw Docker Engine payloads into a safe ContainerSample.

    SECURITY: Explicitly allowlists only safe metadata and resource stats.
    Never reads or emits env vars, labels, mounts/volumes, commands, or logs.
    """
    ts = now if now is not None else time.time()
    cid = str(summary.get("Id") or "")[:12]
    names = summary.get("Names") or []
    raw_name = str(names[0]) if names else cid
    name = raw_name.lstrip("/")
    image = str(summary.get("Image") or "unknown")
    state = normalize_state(str(summary.get("State") or "exited"))
    status_text = str(summary.get("Status") or "")
    health = parse_health_from_status(status_text)
    restart_count = int(summary.get("RestartCount") or 0)
    uptime = parse_uptime_seconds(summary.get("StartedAt"), ts) if state == "running" else 0

    cpu_pct = 0.0
    mem_used = 0
    mem_limit = 0
    rx_rate = 0.0
    tx_rate = 0.0
    blk_r: int | None = None
    blk_w: int | None = None
    next_net: tuple[int, int, float] | None = None

    if stats and state != "exited":
        cpu_pct = parse_cpu_percent(stats)
        mem_used, mem_limit = parse_memory_bytes(stats)
        rx_total, tx_total = parse_network_totals(stats)
        next_net = (rx_total, tx_total, ts)
        if prev_net is not None:
            dt = max(ts - prev_net[2], 0.1)
            rx_rate = round(max(0, rx_total - prev_net[0]) / dt, 1)
            tx_rate = round(max(0, tx_total - prev_net[1]) / dt, 1)
        blk_r, blk_w = parse_block_io(stats)

    meta = (fish_meta or {}).get(name, {})
    sample = ContainerSample(
        id=cid,
        name=name,
        image=image,
        state=state,
        health=health,
        status_text=status_text,
        cpu_percent=cpu_pct,
        memory_used_bytes=mem_used,
        memory_limit_bytes=mem_limit,
        network_rx_bytes_per_sec=rx_rate,
        network_tx_bytes_per_sec=tx_rate,
        block_read_bytes=blk_r,
        block_write_bytes=blk_w,
        restart_count=restart_count,
        uptime_seconds=uptime,
        nickname=meta.get("nickname"),
        favorite=bool(meta.get("favorite", False)),
    )
    sample.appearance = compute_appearance(sample)
    return sample, next_net


class DockerProxyCollector:
    """Read-only collector talking to a restricted docker-socket-proxy over HTTP.

    Issues GET requests to /containers/json, /containers/{id}/stats, and
    (optionally, when INFO=1) /info to read host MemTotal.
    Has no write methods (start/stop/restart/exec/logs) by design.
    """

    def __init__(self, proxy_url: str, timeout_seconds: float = 5.0) -> None:
        self.proxy_url = proxy_url.rstrip("/")
        self.timeout = timeout_seconds
        self._prev_net: dict[str, tuple[int, int, float]] = {}
        self._host_mem_total: int | None = None
        self._last_info_attempt_at: float = 0.0

    async def _fetch_host_memory_total(self, client: httpx.AsyncClient, now: float) -> int:
        """Return host physical RAM from Docker /info MemTotal, or 0 if unavailable."""
        if self._host_mem_total is not None and self._host_mem_total > 0:
            return self._host_mem_total
        # Avoid hammering /info on every poll when socket-proxy has INFO=0
        if self._last_info_attempt_at > 0 and (now - self._last_info_attempt_at) < 60.0:
            return 0
        self._last_info_attempt_at = now
        try:
            iresp = await client.get("/info")
            if iresp.status_code == 200:
                info = iresp.json()
                mem_total = int(info.get("MemTotal") or 0)
                if mem_total > 0:
                    self._host_mem_total = mem_total
                    return mem_total
        except (httpx.HTTPError, ValueError, TypeError):
            pass
        return 0

    async def collect(self, fish_meta: dict[str, dict] | None = None) -> TankSnapshot:
        now = time.time()
        async with httpx.AsyncClient(base_url=self.proxy_url, timeout=self.timeout) as client:
            resp = await client.get("/containers/json", params={"all": "1"})
            resp.raise_for_status()
            summaries: list[dict[str, Any]] = resp.json()
            host_mem_total = await self._fetch_host_memory_total(client, now)

            sem = asyncio.Semaphore(8)

            async def fetch_stats(summary: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any] | None]:
                if normalize_state(str(summary.get("State") or "")) == "exited":
                    return summary, None
                cid = str(summary.get("Id") or "")
                async with sem:
                    try:
                        sresp = await client.get(f"/containers/{cid}/stats", params={"stream": "false"})
                        if sresp.status_code == 200:
                            return summary, sresp.json()
                    except httpx.HTTPError:
                        pass
                return summary, None

            results = await asyncio.gather(*(fetch_stats(s) for s in summaries))

        containers: list[ContainerSample] = []
        running = unhealthy = restarting = exited = 0
        total_cpu = 0.0
        total_mem = 0

        for summary, stats in results:
            cid = str(summary.get("Id") or "")[:12]
            sample, next_net = build_container_sample(
                summary=summary,
                stats=stats,
                prev_net=self._prev_net.get(cid),
                now=now,
                fish_meta=fish_meta,
            )
            if next_net is not None:
                self._prev_net[cid] = next_net
            containers.append(sample)

            if sample.state == "running":
                running += 1
            elif sample.state == "exited":
                exited += 1
            elif sample.state == "restarting":
                restarting += 1
            if sample.health == "unhealthy":
                unhealthy += 1
            total_cpu += sample.cpu_percent
            total_mem += sample.memory_used_bytes

        totals = TankTotals(
            containers_running=running,
            containers_total=len(containers),
            total_cpu_percent=round(total_cpu, 2),
            total_memory_used_bytes=total_mem,
            total_memory_limit_bytes=host_mem_total,
            unhealthy_count=unhealthy,
            restarting_count=restarting,
            exited_count=exited,
        )
        return TankSnapshot(
            timestamp=now,
            source="proxy",
            stale=False,
            totals=totals,
            containers=containers,
        )
