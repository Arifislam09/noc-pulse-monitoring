from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
DB_PATH = BASE_DIR / "noc_monitor.db"
STATIC_DIR = BASE_DIR / "static"
TEMPLATES_DIR = BASE_DIR / "templates"
FRONTEND_DIST_DIR = BASE_DIR / "frontend" / "dist"

DEFAULT_POLL_INTERVAL_SEC = 10
HISTORY_RETENTION_HOURS = 72
HOST = "0.0.0.0"
PORT = 8080
