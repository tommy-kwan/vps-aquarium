FROM node:22-alpine AS frontend-build
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM python:3.12-slim
WORKDIR /app

COPY pyproject.toml ./
RUN pip install --no-cache-dir fastapi "uvicorn[standard]" pydantic httpx

COPY backend/ ./backend/
COPY --from=frontend-build /app/frontend/dist ./frontend/dist

RUN useradd --create-home --shell /bin/bash aquarium && mkdir -p /data && chown -R aquarium:aquarium /data /app
USER aquarium

ENV AQUARIUM_HOST=0.0.0.0 \
    AQUARIUM_PORT=8080 \
    AQUARIUM_MODE=mock \
    AQUARIUM_DB_PATH=/data/aquarium.db \
    AQUARIUM_STATIC_DIR=/app/frontend/dist

EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD python -c "import os, urllib.request; urllib.request.urlopen(f\"http://127.0.0.1:{os.environ.get('AQUARIUM_PORT', '8080')}/healthz\")"

CMD ["sh", "-c", "exec uvicorn backend.main:app --host \"${AQUARIUM_HOST:-0.0.0.0}\" --port \"${AQUARIUM_PORT:-8080}\""]
