# Single image: builds the frontend, then serves it plus the API from one
# uvicorn process (api/serve.py), the same layout as Slang. The SQLite db and
# the live official levels both live in /app/data: bind-mount it (see
# docker-compose.yml). The image's levels/ only seed /app/data/levels the
# first time; after that admins change the official set from the site, and a
# rebuild never overwrites it.

FROM node:20-slim AS frontend
WORKDIR /build
COPY package.json package-lock.json ./
RUN npm ci
COPY index.html vite.config.js ./
COPY src ./src
COPY tools ./tools
RUN npx vite build

FROM python:3.11-slim
WORKDIR /app

COPY api/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY api/main.py api/serve.py ./
COPY levels ./levels-seed
COPY --from=frontend /build/dist ./static

RUN mkdir -p /app/data

ENV DATABASE_NAME=/app/data/spinner.db \
    LEVELS_DIR=/app/data/levels \
    LEVELS_SEED=/app/levels-seed \
    STATIC_DIR=/app/static \
    PORT=5007

CMD ["sh", "-c", "python -m uvicorn serve:app --host 0.0.0.0 --port ${PORT}"]
