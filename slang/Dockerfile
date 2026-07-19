# Single image: builds the frontend, then serves it plus the API from one
# uvicorn process (see api/serve.py). The SQLite db lives in /app/data —
# bind-mount that to keep the file on the host (see docker-compose.yml).

FROM node:20-slim AS frontend
WORKDIR /build
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM python:3.11-slim
WORKDIR /app

COPY api/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY api/main.py api/serve.py ./
COPY api/game_levels ./game_levels
COPY --from=frontend /build/dist ./static

RUN mkdir -p /app/data

ENV DATABASE_NAME=/app/data/slang.db \
    GAME_LEVELS_DIR=/app/game_levels \
    STATIC_DIR=/app/static \
    PORT=5005

CMD ["sh", "-c", "python -m uvicorn serve:app --host 0.0.0.0 --port ${PORT}"]
