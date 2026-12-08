import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
PRESET = DATA / "preset"
STATIC = ROOT / "app" / "static"
DB_PATH = Path(os.environ.get("TP53_DB_PATH", DATA / "app.db"))
MAX_UPLOAD = 5 * 1024 * 1024
MAX_SEQUENCES = 20
MAX_RECORD_LENGTH = 6_000
MAX_ALIGNMENT_CELLS = 40_000
MAX_PAIRWISE_WORK = 175_000_000
