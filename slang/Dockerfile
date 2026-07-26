# Single image: builds the frontend, then serves it plus the API from one
# uvicorn process (see api/serve.py). The SQLite db lives in /app/data,
# bind-mount that to keep the file on the host (see docker-compose.yml).

FROM node:20-slim AS frontend
WORKDIR /build
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
# The social-preview URLs in index.html are baked in at build time, so the real
# origin has to be known here rather than at run time. Unset falls back to the
# placeholder in frontend/.env, which makes link previews break, not the game.
ARG SITE_ORIGIN=""
RUN if [ -z "$SITE_ORIGIN" ]; then \
      echo "ERROR: SITE_ORIGIN build arg is empty." >&2; \
      echo "  The social-preview URLs are baked into index.html at build time, so an" >&2; \
      echo "  unset origin ships a broken og:image that only shows up once someone" >&2; \
      echo "  posts a link. Set SITE_ORIGIN in the .env file next to docker-compose.yml" >&2; \
      echo "  (e.g. SITE_ORIGIN=https://example.com, no trailing slash)." >&2; \
      exit 1; \
    fi; \
    VITE_SITE_ORIGIN="$SITE_ORIGIN" npm run build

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
