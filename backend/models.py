from __future__ import annotations

from typing import Literal
from pydantic import BaseModel, Field


ContainerHealth = Literal["healthy", "unhealthy", "starting", "none"]
ContainerState = Literal["running", "exited", "restarting", "paused", "created", "dead"]
DisplayStatus = Literal["healthy", "unhealthy", "exited", "restarting"]
FishSpecies = Literal["round", "puffer", "clown", "whale", "angler", "tang", "guppy"]


class FishAppearance(BaseModel):
    """Deterministic visual appearance derived from container image/name."""
    species: FishSpecies
    primary_color: str
    secondary_color: str
    fin_color: str
    stripe_count: int = Field(ge=0, le=4)
    size_px: float = Field(ge=14.0, le=120.0)
    speed_factor: float = Field(ge=0.0, le=3.5)
    tail_freq_hz: float = Field(ge=0.0, le=8.0)
    bubble_rate: float = Field(ge=0.0, le=5.0)
    display_status: DisplayStatus


class ContainerSample(BaseModel):
    """Safe, read-only container metrics. Never includes env, labels, volumes, cmd, or logs."""
    id: str
    name: str
    image: str
    state: ContainerState
    health: ContainerHealth = "none"
    status_text: str = ""
    cpu_percent: float = Field(ge=0.0, default=0.0)
    memory_used_bytes: int = Field(ge=0, default=0)
    memory_limit_bytes: int = Field(ge=0, default=0)
    network_rx_bytes_per_sec: float = Field(ge=0.0, default=0.0)
    network_tx_bytes_per_sec: float = Field(ge=0.0, default=0.0)
    block_read_bytes: int | None = Field(ge=0, default=None)
    block_write_bytes: int | None = Field(ge=0, default=None)
    restart_count: int = Field(ge=0, default=0)
    uptime_seconds: int = Field(ge=0, default=0)
    nickname: str | None = None
    favorite: bool = False
    appearance: FishAppearance | None = None


class TankTotals(BaseModel):
    containers_running: int
    containers_total: int
    total_cpu_percent: float
    total_memory_used_bytes: int
    total_memory_limit_bytes: int
    unhealthy_count: int
    restarting_count: int
    exited_count: int


class TankSnapshot(BaseModel):
    timestamp: float
    source: Literal["mock", "proxy", "push"]
    stale: bool = False
    totals: TankTotals
    containers: list[ContainerSample]


class HistoryPoint(BaseModel):
    timestamp: float
    cpu_percent: float
    memory_used_bytes: int


class NicknameUpdate(BaseModel):
    nickname: str | None = Field(default=None, max_length=40)
    favorite: bool | None = None
