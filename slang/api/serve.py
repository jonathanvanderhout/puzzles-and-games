# serve.py — production entry point for the single-image deployment.
#
# The frontend always talks same-origin under /api (see
# frontend/src/net/api.js); in dev the Vite server strips that prefix and
# proxies to uvicorn. Here the mount does the same job: main.app answers
# under /api (its rate-limit middleware included), and the built frontend
# is served as static files at /.
import os

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

from main import app as api

STATIC_DIR = os.getenv("STATIC_DIR", "static")

app = FastAPI(openapi_url=None)
app.mount("/api", api)
app.mount("/", StaticFiles(directory=STATIC_DIR, html=True), name="frontend")
