# api/Dockerfile
FROM python:3.11-slim

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY main.py .

# persistent data: the SQLite db and the committed game-level files
RUN mkdir -p /app/data /app/game_levels

EXPOSE 8000

ENV DATABASE_NAME=/app/data/slang.db
ENV GAME_LEVELS_DIR=/app/game_levels
ENV PORT=8000

CMD ["python", "-m", "uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
