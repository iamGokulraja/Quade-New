"""
Phase 8: Production Gunicorn + Uvicorn Multi-Worker Configuration for 100+ Concurrent Users.
Start command:
  gunicorn -c gunicorn_conf.py app.main:app
"""

import multiprocessing
import os

_default_workers = multiprocessing.cpu_count() * 2 + 1
workers = int(os.getenv("WEB_CONCURRENCY", str(_default_workers)))
worker_class = "uvicorn_worker.UvicornWorker"
bind = os.getenv("GUNICORN_BIND", "0.0.0.0:8000")
timeout = int(os.getenv("GUNICORN_TIMEOUT", "120"))
graceful_timeout = 30
keepalive = 5
max_requests = 1000
max_requests_jitter = 100
forwarded_allow_ips = "*"
accesslog = "-"
errorlog = "-"
loglevel = os.getenv("LOG_LEVEL", "info")
