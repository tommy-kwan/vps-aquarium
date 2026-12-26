"""Unit tests for read-only Docker collector parsing and security allowlisting."""

from backend.collector import (
    build_container_sample,
    parse_block_io,
    parse_cpu_percent,
    parse_health_from_status,
    parse_memory_bytes,
    parse_network_totals,
)


def test_collector_strips_env_labels_volumes_and_commands() -> None:
    # Raw Docker Engine summary payload containing sensitive fields that MUST NEVER be emitted
    summary = {
        "Id": "abcdef1234567890fedcba",
        "Names": ["/postgres-main"],
        "Image": "postgres:16-alpine",
        "State": "running",
        "Status": "Up 12 days (healthy)",
        "Command": "postgres -c password=SUPER_SECRET",
        "Labels": {"com.example.secret": "top-secret-label"},
        "Mounts": [{"Source": "/var/lib/secret-volume", "Destination": "/data"}],
        "Env": ["DATABASE_PASSWORD=do-not-expose"],
        "RestartCount": 2,
        "StartedAt": "2026-12-14T00:00:00Z",
    }
    stats = {
        "cpu_stats": {
            "cpu_usage": {"total_usage": 200_000_000, "percpu_usage": [1, 1]},
            "system_cpu_usage": 1_000_000_000,
            "online_cpus": 2,
        },
        "precpu_stats": {
            "cpu_usage": {"total_usage": 100_000_000},
            "system_cpu_usage": 500_000_000,
        },
        "memory_stats": {
            "usage": 500_000_000,
            "limit": 2_000_000_000,
            "stats": {"inactive_file": 100_000_000},
        },
        "networks": {
            "eth0": {"rx_bytes": 10_000, "tx_bytes": 20_000},
        },
        "blkio_stats": {
            "io_service_bytes_recursive": [
                {"op": "Read", "value": 4096},
                {"op": "Write", "value": 8192},
            ]
        },
    }

    sample, net = build_container_sample(
        summary=summary,
        stats=stats,
        prev_net=(5_000, 10_000, 1000.0),
        now=1002.0,
    )
    dumped = sample.model_dump_json()

    assert "SUPER_SECRET" not in dumped
    assert "top-secret-label" not in dumped
    assert "secret-volume" not in dumped
    assert "DATABASE_PASSWORD" not in dumped
    assert "do-not-expose" not in dumped

    assert sample.id == "abcdef123456"
    assert sample.name == "postgres-main"
    assert sample.health == "healthy"
    assert sample.cpu_percent == 40.0
    assert sample.memory_used_bytes == 400_000_000
    assert sample.memory_limit_bytes == 2_000_000_000
    assert sample.network_rx_bytes_per_sec == 2500.0
    assert sample.network_tx_bytes_per_sec == 5000.0
    assert sample.block_read_bytes == 4096
    assert sample.block_write_bytes == 8192
    assert net == (10_000, 20_000, 1002.0)


def test_parse_helpers_handle_missing_fields() -> None:
    assert parse_cpu_percent({}) == 0.0
    assert parse_memory_bytes({}) == (0, 0)
    assert parse_network_totals({}) == (0, 0)
    assert parse_block_io({}) == (None, None)
    assert parse_health_from_status("Up 3 hours (unhealthy)") == "unhealthy"
    assert parse_health_from_status("Up 3 hours (health: starting)") == "starting"
    assert parse_health_from_status("Up 3 hours") == "none"


async def test_proxy_collector_uses_host_mem_total_not_container_sum(monkeypatch) -> None:
    import httpx
    from backend.collector import DockerProxyCollector

    gb = 1024 * 1024 * 1024
    host_ram = 16 * gb

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/containers/json":
            return httpx.Response(
                200,
                json=[
                    {"Id": "aaa111222333", "Names": ["/app-1"], "Image": "python:3.12", "State": "running", "Status": "Up 1h (healthy)"},
                    {"Id": "bbb111222333", "Names": ["/app-2"], "Image": "python:3.12", "State": "running", "Status": "Up 1h (healthy)"},
                ],
            )
        if request.url.path == "/info":
            return httpx.Response(200, json={"MemTotal": host_ram})
        if request.url.path.endswith("/stats"):
            return httpx.Response(
                200,
                json={
                    "memory_stats": {"usage": 2 * gb, "limit": host_ram, "stats": {}},
                    "cpu_stats": {},
                    "precpu_stats": {},
                    "networks": {},
                },
            )
        return httpx.Response(404)

    real_client = httpx.AsyncClient
    monkeypatch.setattr(
        httpx,
        "AsyncClient",
        lambda **kwargs: real_client(transport=httpx.MockTransport(handler), **kwargs),
    )

    collector = DockerProxyCollector("http://docker-proxy:2375")
    snap = await collector.collect()
    assert snap.totals.total_memory_used_bytes == 4 * gb
    assert snap.totals.total_memory_limit_bytes == host_ram


async def test_proxy_collector_returns_zero_limit_when_info_forbidden(monkeypatch) -> None:
    import httpx
    from backend.collector import DockerProxyCollector

    gb = 1024 * 1024 * 1024
    host_ram = 16 * gb

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/containers/json":
            return httpx.Response(
                200,
                json=[
                    {"Id": "aaa111222333", "Names": ["/app-1"], "Image": "python:3.12", "State": "running", "Status": "Up 1h (healthy)"},
                    {"Id": "bbb111222333", "Names": ["/app-2"], "Image": "python:3.12", "State": "running", "Status": "Up 1h (healthy)"},
                ],
            )
        if request.url.path == "/info":
            return httpx.Response(403, text="Forbidden")
        if request.url.path.endswith("/stats"):
            return httpx.Response(
                200,
                json={
                    "memory_stats": {"usage": 2 * gb, "limit": host_ram, "stats": {}},
                    "cpu_stats": {},
                    "precpu_stats": {},
                    "networks": {},
                },
            )
        return httpx.Response(404)

    real_client = httpx.AsyncClient
    monkeypatch.setattr(
        httpx,
        "AsyncClient",
        lambda **kwargs: real_client(transport=httpx.MockTransport(handler), **kwargs),
    )

    collector = DockerProxyCollector("http://docker-proxy:2375")
    snap = await collector.collect()
    assert snap.totals.total_memory_used_bytes == 4 * gb
    assert snap.totals.total_memory_limit_bytes == 0
