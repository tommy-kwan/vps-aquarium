"""Unit tests for deterministic metric-to-fish mapping."""

from backend.mapping import (
    compute_appearance,
    cpu_to_speed_factor,
    cpu_to_tail_freq_hz,
    memory_to_size_px,
    net_to_bubble_rate,
    resolve_display_status,
    stable_hash_int,
)
from backend.models import ContainerSample

MB = 1024 * 1024
GB = 1024 * MB


def test_memory_to_size_log_scale() -> None:
    s_0 = memory_to_size_px(0)
    s_128 = memory_to_size_px(128 * MB)
    s_3g = memory_to_size_px(3 * GB)
    s_16g = memory_to_size_px(16 * GB)

    assert s_0 == 14.0
    assert s_3g > s_128 * 1.7
    assert s_3g < 108.0
    assert s_16g == 108.0


def test_cpu_to_speed_and_tail() -> None:
    assert cpu_to_speed_factor(0) == 0.15
    assert cpu_to_speed_factor(80) > cpu_to_speed_factor(5)
    assert cpu_to_speed_factor(500) <= 3.0
    assert cpu_to_tail_freq_hz(80) > cpu_to_tail_freq_hz(1)


def test_net_to_bubble_rate() -> None:
    assert net_to_bubble_rate(0, 0) < net_to_bubble_rate(50_000, 50_000)
    assert net_to_bubble_rate(100_000_000, 100_000_000) <= 4.5


def test_stable_hash_and_species_color() -> None:
    assert stable_hash_int("postgres:16|db") == stable_hash_int("postgres:16|db")
    assert stable_hash_int("postgres:16|db-a") != stable_hash_int("postgres:16|db-b")

    sample = ContainerSample(
        id="abc123",
        name="postgres-main",
        image="postgres:16-alpine",
        state="running",
        health="healthy",
        cpu_percent=12.0,
        memory_used_bytes=3 * GB,
        memory_limit_bytes=6 * GB,
    )
    a1 = compute_appearance(sample)
    a2 = compute_appearance(sample)
    assert a1 == a2
    assert a1.species == "whale"
    assert a1.display_status == "healthy"


def test_exited_container_is_grey_and_still() -> None:
    sample = ContainerSample(
        id="dead1",
        name="old-job",
        image="python:3.11-slim",
        state="exited",
        health="none",
        cpu_percent=0.0,
        memory_used_bytes=0,
        memory_limit_bytes=512 * MB,
    )
    a = compute_appearance(sample)
    assert a.display_status == "exited"
    assert a.size_px >= 28.0
    assert a.speed_factor == 0.0
    assert a.tail_freq_hz == 0.0
    assert a.bubble_rate == 0.0
    assert a.primary_color == "#64748b"


def test_resolve_display_status() -> None:
    assert resolve_display_status("exited", "none") == "exited"
    assert resolve_display_status("restarting", "starting") == "restarting"
    assert resolve_display_status("running", "unhealthy") == "unhealthy"
    assert resolve_display_status("running", "healthy") == "healthy"
