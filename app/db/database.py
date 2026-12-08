import hashlib
import json
import sqlite3
from contextlib import contextmanager
from pathlib import Path


class Database:
    def __init__(self, path):
        self.path = Path(path)

    @contextmanager
    def connect(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        db = sqlite3.connect(self.path, timeout=10)
        try:
            db.row_factory = sqlite3.Row
            db.execute("PRAGMA foreign_keys = ON")
            yield db
            db.commit()
        except BaseException:
            db.rollback()
            raise
        finally:
            db.close()

    def initialize(self):
        with self.connect() as db:
            db.executescript(Path(__file__).with_name("schema.sql").read_text(encoding="utf-8"))


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def decode(value):
    return json.loads(value)


def save_sequence(db, item, workspace=None):
    checksum = hashlib.sha256(encode([item["molecule"], item["aligned"], item["description"]]).encode()).hexdigest()
    if workspace is None:
        existing = db.execute(
            "SELECT id FROM sequence WHERE source='preset' AND json_extract(payload, '$.accession')=?",
            (item["accession"],),
        ).fetchone()
        if existing:
            db.execute(
                "UPDATE sequence SET checksum=?,label=?,payload=? WHERE id=?",
                (checksum, item["label"], encode(item), existing["id"]),
            )
            return {"id": existing["id"], **item}
    db.execute(
        "INSERT OR IGNORE INTO sequence(workspace_id,source,checksum,label,payload) VALUES(?,?,?,?,?)",
        (workspace, item["source"], checksum, item["label"], encode(item)),
    )
    row = db.execute(
        "SELECT id,payload FROM sequence WHERE workspace_id IS ? AND checksum=? AND label=?",
        (workspace, checksum, item["label"]),
    ).fetchone()
    return sequence_record(row)


def sequence_record(row):
    return {"id": row["id"], **decode(row["payload"])}
