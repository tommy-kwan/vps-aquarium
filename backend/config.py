from __future__ import annotations

import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Settings:
    mode: str = os.getenv("AQUARIUM_MODE", "mock").lower()  # "mock" | "proxy" | "push"
    docker_proxy_url: str = os.getenv("DOCKER_PROXY_URL", "http://docker-proxy:2375")
    push_token: str = os.getenv("AQUARIUM_PUSH_TOKEN", "")
    poll_interval_seconds: float = float(os.getenv("POLL_INTERVAL_SECONDS", "2.0"))
    stale_after_seconds: float = float(os.getenv("STALE_AFTER_SECONDS", "30.0"))
    db_path: str = os.getenv("AQUARIUM_DB_PATH", "aquarium.db")
    history_retention_hours: int = int(os.getenv("HISTORY_RETENTION_HOURS", "24"))
    host: str = os.getenv("AQUARIUM_HOST", "127.0.0.1")
    port: int = int(os.getenv("AQUARIUM_PORT", "8080"))
    static_dir: str = os.getenv("AQUARIUM_STATIC_DIR", "frontend/dist")
    mock_container_count: int = int(os.getenv("MOCK_CONTAINER_COUNT", "34"))


settings = Settings()
