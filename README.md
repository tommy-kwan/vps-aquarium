# VPS Aquarium

A playful, self-hosted, **read-only** web app that turns your Docker containers into cute animated fish in a live aquarium. Glance at the tank to spot which containers are huge, busy, unhealthy, restarting, or quietly sleeping — then click any fish for exact numbers and 1-hour sparklines.

## Quick start

```bash
docker compose up -d --build
```

Open `http://127.0.0.1:8080` (or your configured `AQUARIUM_PORT`). By default it runs in read-only **proxy mode** via `docker-socket-proxy`. To run with mock data instead:

```bash
AQUARIUM_MODE=mock docker compose up -d --build
```

In mock mode you will see 34 containers swimming in the tank:
- **1 × ~3 GB whale** (`postgres-main`)
- **1 × unhealthy** (`billing-worker` — upside-down, dizzy, red `!` badge)
- **1 × exited** (`legacy-importer` — grey, X-eyes, resting on the sand)
- **1 × restarting** (`webhook-relay` — bouncing with a `↻12` counter)
- Several idle databases quietly drifting near the bottom

### Local development (without Docker)

```bash
# Backend
python3 -m venv .venv
.venv/bin/pip install fastapi "uvicorn[standard]" pydantic httpx pytest pytest-asyncio
.venv/bin/uvicorn backend.main:app --reload --port 8080

# Frontend (separate terminal)
cd frontend
npm install
npm run dev
```

## Metric → Fish Mapping

| Docker Metric | Visual Mapping | Formula / Rule |
| :--- | :--- | :--- |
| **Memory used** | Fish size (`size_px`) | Log scale `18px + 60px * log2(1 + MB) / log2(4097)`. A 3 GB container is ~67 px and becomes a `whale` (≥1.5 GB). |
| **CPU %** | Swim speed & tail-wag frequency | `speed = 0.18 + 0.34 * sqrt(min(cpu, 200))` (capped at `3.0`); idle (<2%) drifts near the sand. |
| **Health / State** | Pose & color | `healthy` = normal; `unhealthy` = upside-down/dizzy + `!` badge; `restarting` = bouncing + `↻N`; `exited` = grey, X-eyes, resting on sand. |
| **Network RX/TX** | Bubble rate & size | `0.15 + 0.55 * log10(1 + total_KBps)` bubbles/sec emitted from the fish's mouth. |
| **Uptime** | Age pill in detail panel | e.g. `up 12d` (kept out of the tank view to reduce clutter). |
| **Image + Name** | Species & color palette | Deterministic SHA-256 (backend) / FNV-1a (client fallback) hash so fish look the same across restarts. |

## Interactions (all read-only)

- **Click/tap a fish:** highlights it and opens the detail panel with exact metrics, 1h CPU/memory sparklines, local nickname, and favorite star.
- **Feed the tank:** click the water surface or the **Feed** button to drop cosmetic food pellets. Healthy fish gather and nibble; unhealthy stays dizzy; exited ignores it.
- **Tap the glass:** double-click/double-tap startles nearby fish (throttled to prevent spam).
- **Pointer/touch current:** moving through the water gently pushes fish and bubbles.
- **Day/Night lighting:** cycles `Auto (Hong Kong time)` / `Day` / `Night`. Idle fish sleep with `Zzz` bubbles at night.
- **Filter chips:** `All`, `Healthy`, `Unhealthy`, `Exited`, `Big eaters` (top 20% memory). Non-matching fish fade to silhouettes.
- **24h Timeline scrubber:** drag back to inspect historical size/speed; clearly badged as `HISTORY` with a **Back to live** button.
- **Snapshot:** exports the current tank as a PNG with totals; toggle **Guest** to hide exact resource numbers.

## Connecting a real VPS safely

**Recommended default: read-only `docker-socket-proxy` on an internal Docker network** (configured in `docker-compose.yml`):

```bash
docker compose up -d --build
```

- The web app **never** mounts `/var/run/docker.sock`.
- `tecnativa/docker-socket-proxy` exposes only `CONTAINERS=1` with `POST=0`, `EXEC=0`, `LOGS=0`, `VOLUMES=0`, `SECRETS=0`, `CONFIGS=0`.
- `backend/collector.py` explicitly allowlists only container ID, name, image, state, status/health, CPU, memory, network RX/TX, block I/O, restart count, and uptime. It **never** reads or emits environment variables, labels, volume paths, commands, or log contents.
- Default Compose binding is `127.0.0.1:8080`. Put it behind **Tailscale** or a reverse proxy with authentication (e.g. Caddy basic auth / Authelia) before accessing remotely.

### Alternative: Push mode

Set `AQUARIUM_MODE=push` and `AQUARIUM_PUSH_TOKEN=<long-random-secret>` on the server, and have a small host-side cron/systemd script `POST /api/ingest` with `Authorization: Bearer <token>`. This avoids even running a socket proxy on the same Compose network as the web app, at the cost of managing a token and host script.

## Running tests

```bash
# Backend (pytest)
.venv/bin/pytest -v

# Frontend (TypeScript + Vitest)
cd frontend && npm run typecheck && npm test
```

## Resource budget

Designed to idle well under 300 MB RAM and negligible CPU. Both Compose files enforce `256M` memory and `0.50` CPU limits on the app (and `64M` / `0.15` on the socket proxy), plus healthchecks, log rotation, and `restart: unless-stopped`.

## Known limitations / Phase 2

- No start/stop/restart, exec, or log streaming buttons (intentionally out of scope).
- Phase-2 ideas: redacted error-log speech bubbles, network destination flags, e-ink/TRMNL static snapshot endpoint, subtle optional sound effects.
