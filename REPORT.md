# VPS Aquarium — Delivery Report

## What was built

A complete, self-contained **VPS Aquarium** MVP in `/home/antigravity/vps-aquarium` (new git repository, nothing on your VPS or existing containers/databases touched):

- **Backend (`backend/`):** Python 3.12 + FastAPI + Pydantic + SQLite + `httpx`.
  - `mock_data.py`: 34 realistic fake containers (including `postgres-main` 3 GB whale, `billing-worker` unhealthy, `legacy-importer` exited, `webhook-relay` restarting, idle databases, and Python microservices).
  - `mapping.py`: Deterministic log-scale memory→size, sqrt CPU→speed/tail-wag, net→bubble rate, and SHA-256 species/color hash.
  - `storage.py`: SQLite WAL storage for 24h CPU/memory history with automatic pruning, plus local nicknames & favorites.
  - `collector.py`: Read-only `DockerProxyCollector` with strict field allowlisting (never emits env vars, labels, mounts/volumes, commands, or logs).
  - `main.py`: FastAPI server with SSE live stream (throttled to ≤1/s), REST endpoints, push-mode ingest endpoint, stale-data detection (>30s), and static SPA serving.
- **Frontend (`frontend/`):** Strict TypeScript + Canvas 2D + Vite (no React/Vue).
  - Smooth 60 fps canvas animation with depth layers, gentle pairwise collision avoidance, light rays, swaying seaweed, sand, pebbles, bubbles, food pellets, and `Zzz` sleep bubbles.
  - Full interactive feature set: click/tap detail panel with 1h sparklines, Feed button/surface click, double-click glass startle (throttled), pointer/touch current, Auto (Hong Kong time) / Day / Night lighting, filter chips with silhouette fading, search, 24h timeline scrubber with `HISTORY` badge and `Back to live`, local nicknames/favorites, PNG snapshot export, and Guest mode.
- **Docker & Config:** `Dockerfile` (multi-stage non-root), `docker-compose.yml` (zero-config mock demo bound to `127.0.0.1:8080`), and `docker-compose.prod.yml` (read-only `docker-socket-proxy` example).

## Verification results

- **Backend unit & API tests:** `pytest -v` → **11 passed** (mapping, collector security stripping, SQLite pruning/nicknames, API endpoints).
- **Frontend typecheck, build & unit tests:** `tsc --noEmit && vite build && vitest run` → **build succeeded** (25.25 kB JS / 5.58 kB CSS gzip-friendly bundle), **5 passed**.
- **Git status:** Clean new repository in `/home/antigravity/vps-aquarium`.

## Security decisions

- No raw Docker socket mounted in the web app.
- Read-only `tecnativa/docker-socket-proxy` restricted to `CONTAINERS=1` with all write/exec/log/secret flags set to `0` on an `internal: true` Docker network.
- Explicit field allowlist in `build_container_sample` verified by `test_collector_strips_env_labels_volumes_and_commands`.
- Default Compose port binding is `127.0.0.1:8080` so the UI is never publicly exposed without Tailscale or an auth proxy.

## Deliberately left for Phase 2

- Error-log spike speech bubbles (with redaction).
- Network destination flags.
- E-ink / TRMNL static snapshot endpoint.
- Optional subtle ambient sound effects.
- Write actions (start/stop/restart) — intentionally excluded from MVP.
