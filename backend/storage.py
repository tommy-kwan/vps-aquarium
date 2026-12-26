from __future__ import annotations

import sqlite3
import time
from pathlib import Path
from typing import Iterable

from backend.models import ContainerSample, HistoryPoint


class AquariumStorage:
    """SQLite storage for 24-hour CPU/memory samples and local fish nicknames/favorites."""

    def __init__(self, db_path: str = "aquarium.db", retention_hours: int = 24) -> None:
        self.db_path = db_path
        self.retention_seconds = max(1, retention_hours) * 3600
        if db_path != ":memory:":
            Path(db_path).parent.mkdir(parents=True, exist_ok=True)
        self._conn = sqlite3.connect(db_path, check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._init_schema()

    def _init_schema(self) -> None:
        with self._conn:
            self._conn.executescript(
                """
                PRAGMA journal_mode=WAL;
                CREATE TABLE IF NOT EXISTS samples (
                    container_id TEXT NOT NULL,
                    container_name TEXT NOT NULL,
                    ts REAL NOT NULL,
                    cpu_percent REAL NOT NULL,
                    memory_used_bytes INTEGER NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_samples_cid_ts
                    ON samples (container_id, ts);
                CREATE INDEX IF NOT EXISTS idx_samples_ts
                    ON samples (ts);

                CREATE TABLE IF NOT EXISTS fish_meta (
                    container_name TEXT PRIMARY KEY,
                    nickname TEXT,
                    favorite INTEGER NOT NULL DEFAULT 0,
                    updated_at REAL NOT NULL
                );
                """
            )

    def record_samples(self, timestamp: float, containers: Iterable[ContainerSample]) -> None:
        rows = [
            (
                c.id,
                c.name,
                timestamp,
                float(c.cpu_percent),
                int(c.memory_used_bytes),
            )
            for c in containers
        ]
        if not rows:
            return
        with self._conn:
            self._conn.executemany(
                """
                INSERT INTO samples (container_id, container_name, ts, cpu_percent, memory_used_bytes)
                VALUES (?, ?, ?, ?, ?)
                """,
                rows,
            )

    def prune_old_samples(self, now: float | None = None) -> int:
        cutoff = (now if now is not None else time.time()) - self.retention_seconds
        with self._conn:
            cur = self._conn.execute("DELETE FROM samples WHERE ts < ?", (cutoff,))
            return cur.rowcount

    def get_history(
        self,
        container_id: str,
        window_seconds: int = 3600,
        now: float | None = None,
        max_points: int = 120,
    ) -> list[HistoryPoint]:
        cutoff = (now if now is not None else time.time()) - window_seconds
        rows = self._conn.execute(
            """
            SELECT ts, cpu_percent, memory_used_bytes
            FROM samples
            WHERE container_id = ? AND ts >= ?
            ORDER BY ts ASC
            """,
            (container_id, cutoff),
        ).fetchall()

        points = [
            HistoryPoint(
                timestamp=float(r["ts"]),
                cpu_percent=float(r["cpu_percent"]),
                memory_used_bytes=int(r["memory_used_bytes"]),
            )
            for r in rows
        ]
        if len(points) <= max_points:
            return points
        step = len(points) / max_points
        return [points[int(i * step)] for i in range(max_points)]

    def get_timeline_buckets(
        self,
        window_seconds: int = 86400,
        bucket_seconds: int = 300,
        now: float | None = None,
    ) -> list[dict]:
        """Return bucketed per-container metrics for the timeline scrubber."""
        cutoff = (now if now is not None else time.time()) - window_seconds
        rows = self._conn.execute(
            """
            SELECT
                CAST(ts / ? AS INTEGER) * ? AS bucket_ts,
                container_id,
                container_name,
                AVG(cpu_percent) AS cpu_percent,
                CAST(AVG(memory_used_bytes) AS INTEGER) AS memory_used_bytes
            FROM samples
            WHERE ts >= ?
            GROUP BY bucket_ts, container_id
            ORDER BY bucket_ts ASC
            """,
            (bucket_seconds, bucket_seconds, cutoff),
        ).fetchall()

        buckets: dict[float, dict[str, dict]] = {}
        for r in rows:
            bts = float(r["bucket_ts"])
            buckets.setdefault(bts, {})[r["container_id"]] = {
                "name": r["container_name"],
                "cpu_percent": round(float(r["cpu_percent"]), 2),
                "memory_used_bytes": int(r["memory_used_bytes"]),
            }
        return [
            {"timestamp": ts, "containers": containers}
            for ts, containers in sorted(buckets.items())
        ]

    def set_fish_meta(
        self,
        container_name: str,
        nickname: str | None = None,
        favorite: bool | None = None,
    ) -> dict:
        existing = self.get_fish_meta(container_name)
        new_nick = nickname if nickname is not None else existing.get("nickname")
        if new_nick is not None:
            new_nick = new_nick.strip() or None
        new_fav = int(favorite) if favorite is not None else int(existing.get("favorite", False))
        with self._conn:
            self._conn.execute(
                """
                INSERT INTO fish_meta (container_name, nickname, favorite, updated_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(container_name) DO UPDATE SET
                    nickname = excluded.nickname,
                    favorite = excluded.favorite,
                    updated_at = excluded.updated_at
                """,
                (container_name, new_nick, new_fav, time.time()),
            )
        return {"nickname": new_nick, "favorite": bool(new_fav)}

    def get_fish_meta(self, container_name: str) -> dict:
        row = self._conn.execute(
            "SELECT nickname, favorite FROM fish_meta WHERE container_name = ?",
            (container_name,),
        ).fetchone()
        if not row:
            return {"nickname": None, "favorite": False}
        return {"nickname": row["nickname"], "favorite": bool(row["favorite"])}

    def get_all_fish_meta(self) -> dict[str, dict]:
        rows = self._conn.execute(
            "SELECT container_name, nickname, favorite FROM fish_meta"
        ).fetchall()
        return {
            r["container_name"]: {"nickname": r["nickname"], "favorite": bool(r["favorite"])}
            for r in rows
        }

    def close(self) -> None:
        self._conn.close()
