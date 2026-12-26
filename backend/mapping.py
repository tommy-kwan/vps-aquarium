from __future__ import annotations

import hashlib
import math

from backend.models import ContainerSample, DisplayStatus, FishAppearance, FishSpecies

# Curated playful aquarium palettes: (primary, secondary, fin)
PALETTES: tuple[tuple[str, str, str], ...] = (
    ("#ff7b54", "#ffd56f", "#ff5e3a"),  # Clown coral
    ("#38bdf8", "#bae6fd", "#0284c7"),  # Sky tang
    ("#a78bfa", "#ddd6fe", "#7c3aed"),  # Lavender guppy
    ("#34d399", "#a7f3d0", "#059669"),  # Mint tetra
    ("#fbbf24", "#fef08a", "#d97706"),  # Golden puffer
    ("#f472b6", "#fbcfe8", "#db2777"),  # Bubblegum betta
    ("#2dd4bf", "#99f6e4", "#0d9488"),  # Teal chromis
    ("#fb923c", "#fed7aa", "#ea580c"),  # Tangerine koi
    ("#60a5fa", "#dbeafe", "#2563eb"),  # Cobalt whale
    ("#facc15", "#fef9c3", "#ca8a04"),  # Lemon butterfly
    ("#c084fc", "#f3e8ff", "#9333ea"),  # Orchid angelfish
    ("#4ade80", "#bbf7d0", "#16a34a"),  # Seafoam danio
)

SPECIES_POOL: tuple[FishSpecies, ...] = (
    "round",
    "puffer",
    "clown",
    "tang",
    "guppy",
    "angler",
)

MIN_SIZE_PX = 14.0
EXITED_MIN_SIZE_PX = 28.0
MAX_SIZE_PX = 108.0
WHALE_THRESHOLD_BYTES = 1_500_000_000  # 1.5 GB -> whale silhouette


def stable_hash_int(seed: str) -> int:
    """Return a deterministic unsigned integer hash across restarts and Python processes."""
    digest = hashlib.sha256(seed.encode("utf-8")).digest()
    return int.from_bytes(digest[:8], "big")


def memory_to_size_px(memory_used_bytes: int) -> float:
    """Widened log-scale mapping from memory bytes to fish size in CSS pixels.

    Gives strong visual separation between MB-scale and GB-scale containers:
      0 MB      -> 14 px
      64 MB     -> ~25 px
      256 MB    -> ~38 px
      1 GB      -> ~60 px
      3 GB      -> ~88 px (unmistakably huge)
      6 GB+     -> capped at 108 px
    """
    if memory_used_bytes <= 0:
        return MIN_SIZE_PX
    mb = memory_used_bytes / (1024 * 1024)
    # Power-biased log curve widens the gap between small MB services and GB databases
    normalized = math.log2(1.0 + max(mb, 0.0)) / math.log2(1.0 + 4096.0)
    widened = min(max(normalized, 0.0), 1.0) ** 1.45
    size = MIN_SIZE_PX + (MAX_SIZE_PX - MIN_SIZE_PX) * widened
    return round(min(size, MAX_SIZE_PX), 2)


def cpu_to_speed_factor(cpu_percent: float) -> float:
    """Map CPU % to a swim speed multiplier (0.15 for idle, up to 3.0 for very busy)."""
    if cpu_percent <= 0:
        return 0.15
    # Gentle square-root curve so 5-20% already feels livelier than 0.5%
    speed = 0.18 + 0.34 * math.sqrt(min(cpu_percent, 200.0))
    return round(min(speed, 3.0), 2)


def cpu_to_tail_freq_hz(cpu_percent: float) -> float:
    """Map CPU % to tail wag frequency in Hz."""
    if cpu_percent <= 0:
        return 0.4
    freq = 0.6 + 0.52 * math.sqrt(min(cpu_percent, 200.0))
    return round(min(freq, 7.5), 2)


def net_to_bubble_rate(rx_bytes_per_sec: float, tx_bytes_per_sec: float) -> float:
    """Map combined network RX+TX bytes/sec to bubbles emitted per second."""
    total_kbps = max(rx_bytes_per_sec + tx_bytes_per_sec, 0.0) / 1024.0
    if total_kbps < 1.0:
        return 0.08
    rate = 0.15 + 0.55 * math.log10(1.0 + total_kbps)
    return round(min(rate, 4.5), 2)


def resolve_display_status(state: str, health: str) -> DisplayStatus:
    """Collapse Docker state + healthcheck into one of the four tank poses."""
    if state in ("exited", "dead", "created"):
        return "exited"
    if state == "restarting":
        return "restarting"
    if health == "unhealthy":
        return "unhealthy"
    return "healthy"


def compute_appearance(container: ContainerSample) -> FishAppearance:
    """Deterministically compute a fish's visual appearance from container metrics and identity."""
    seed = f"{container.image}|{container.name}"
    h = stable_hash_int(seed)

    display_status = resolve_display_status(container.state, container.health)
    palette = PALETTES[h % len(PALETTES)]
    species: FishSpecies = (
        "whale"
        if container.memory_used_bytes >= WHALE_THRESHOLD_BYTES and display_status != "exited"
        else SPECIES_POOL[(h >> 8) % len(SPECIES_POOL)]
    )
    stripe_count = (h >> 16) % 4

    size_px = memory_to_size_px(container.memory_used_bytes)
    if display_status == "exited":
        size_px = max(size_px, EXITED_MIN_SIZE_PX)
        speed_factor = 0.0
        tail_freq_hz = 0.0
        bubble_rate = 0.0
        primary, secondary, fin = "#64748b", "#94a3b8", "#475569"
    elif display_status == "unhealthy":
        speed_factor = cpu_to_speed_factor(container.cpu_percent)
        tail_freq_hz = cpu_to_tail_freq_hz(container.cpu_percent)
        bubble_rate = max(1.8, net_to_bubble_rate(
            container.network_rx_bytes_per_sec,
            container.network_tx_bytes_per_sec,
        ))
        primary, secondary, fin = "#ef4444", "#fde047", "#b91c1c"
    else:
        speed_factor = cpu_to_speed_factor(container.cpu_percent)
        tail_freq_hz = cpu_to_tail_freq_hz(container.cpu_percent)
        bubble_rate = net_to_bubble_rate(
            container.network_rx_bytes_per_sec,
            container.network_tx_bytes_per_sec,
        )
        primary, secondary, fin = palette

    return FishAppearance(
        species=species,
        primary_color=primary,
        secondary_color=secondary,
        fin_color=fin,
        stripe_count=stripe_count,
        size_px=size_px,
        speed_factor=speed_factor,
        tail_freq_hz=tail_freq_hz,
        bubble_rate=bubble_rate,
        display_status=display_status,
    )
