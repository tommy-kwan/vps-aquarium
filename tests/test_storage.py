"""Unit tests for SQLite history storage, pruning, and local nicknames."""

from backend.models import ContainerSample
from backend.storage import AquariumStorage


def test_storage_records_and_prunes_old_samples() -> None:
    store = AquariumStorage(db_path=":memory:", retention_hours=24)
    c = ContainerSample(
        id="c01",
        name="postgres-main",
        image="postgres:16-alpine",
        state="running",
        cpu_percent=12.5,
        memory_used_bytes=1024 * 1024 * 1024,
    )

    now = 1_700_000_000.0
    old = now - 25 * 3600
    recent = now - 600

    store.record_samples(old, [c])
    store.record_samples(recent, [c])

    deleted = store.prune_old_samples(now=now)
    assert deleted == 1

    history = store.get_history("c01", window_seconds=86400, now=now)
    assert len(history) == 1
    assert history[0].cpu_percent == 12.5
    store.close()


def test_storage_persists_local_nickname_and_favorite() -> None:
    store = AquariumStorage(db_path=":memory:")
    meta = store.set_fish_meta("postgres-main", nickname="Big Wally", favorite=True)
    assert meta == {"nickname": "Big Wally", "favorite": True}
    assert store.get_fish_meta("postgres-main") == {"nickname": "Big Wally", "favorite": True}
    store.close()
