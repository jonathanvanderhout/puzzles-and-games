# Production entry point: the API under /api and the built frontend at /,
# from one uvicorn process (same layout as Slang).
import os

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

from main import app as api

STATIC_DIR = os.getenv("STATIC_DIR", "static")

app = FastAPI(openapi_url=None)
app.mount("/api", api)
app.mount("/", StaticFiles(directory=STATIC_DIR, html=True), name="frontend")
