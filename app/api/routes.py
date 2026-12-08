import hashlib
import logging
import sqlite3
from collections import deque
from pathlib import Path
from threading import Lock
from time import monotonic
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, Header, Query, Request, UploadFile
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, Field

from app.config import MAX_SEQUENCES, MAX_UPLOAD, PRESET, STATIC
from app.core.blast_parser import parse_blast_xml
from app.core.conservation import smooth
from app.core.errors import AnalysisError
from app.core.fasta import read_fasta
from app.core.msa import validate_min_seqs
from app.core.report import export, generate_pdf, snapshot
from app.db.database import Database, decode, encode, save_sequence, sequence_record
from app.db.seed import STRUCTURES
from app.services.pipeline import FEATURES, SPECIES, input_hash, run_analysis, selected_triplet

router = APIRouter(prefix="/api")
log = logging.getLogger(__name__)

SOURCES = [
    *FEATURES["sources"],
    *({"label": structure["label"], "url": structure["citation"]} for structure in STRUCTURES),
    {"label": "AlphaFold DB (CC BY 4.0)", "url": "https://alphafold.ebi.ac.uk/entry/P04637"},
    {"label": "Biopython", "url": "https://biopython.org/"},
]


class Parameters(BaseModel):
    msa_method: Literal["auto", "mafft", "center_star"] = "auto"
    conservation_metric: Literal["identity", "identity_nogap", "entropy"] = "identity"


class AnalysisRequest(BaseModel):
    mode: Literal["preset", "upload_merge", "upload_query"] = "preset"
    sequence_ids: list[int] = Field(default_factory=list, max_length=MAX_SEQUENCES)
    name: str | None = Field(default=None, max_length=110)
    params: Parameters = Field(default_factory=Parameters)


class TripletRequest(BaseModel):
    sequence_ids: list[int] = Field(min_length=3, max_length=3)
    realign: bool = False


class ReportRequest(BaseModel):
    snapshot: str | None = Field(default=None, max_length=4_300_000)
    sequence_ids: list[int] | None = Field(default=None, min_length=3, max_length=3)
    realign: bool = False


def get_db(request: Request):
    return request.app.state.database


def get_workspace(x_workspace_id: Annotated[str | None, Header()] = None):
    try:
        return str(UUID(x_workspace_id or ""))
    except ValueError as exc:
        raise AnalysisError(
            "WORKSPACE_REQUIRED", "ID workspace harus berupa UUID pada header X-Workspace-Id.", 400
        ) from exc


Db = Annotated[Database, Depends(get_db)]
Workspace = Annotated[str, Depends(get_workspace)]


class RateLimiter:
    def __init__(self):
        self.lock = Lock()
        self.hits = {}

    def allow(self, workspace):
        now = monotonic()
        with self.lock:
            self.hits = {key: hits for key, hits in self.hits.items() if hits[-1] > now - 60}
            hits = self.hits.setdefault(workspace, deque())
            while hits and hits[0] <= now - 60:
                hits.popleft()
            if len(hits) >= 30:
                raise AnalysisError(
                    "RATE_LIMIT", "Terlalu banyak unggahan atau analisis. Coba lagi dalam satu menit.", 429
                )
            hits.append(now)


def use_quota(request: Request, workspace: Workspace):
    request.app.state.limiter.allow(workspace)


Limited = [Depends(use_quota)]


def missing():
    return AnalysisError("NOT_FOUND", "Data tidak ditemukan di workspace ini.", 404)


def read_upload(file, extensions):
    suffix = Path(file.filename or "").suffix.lower()
    if suffix not in extensions:
        raise AnalysisError("FILE_TYPE", f"Pilih file dengan ekstensi {', '.join(sorted(extensions))}.")
    content = file.file.read(MAX_UPLOAD + 1)
    if len(content) > MAX_UPLOAD:
        raise AnalysisError("FILE_TOO_LARGE", "Ukuran file melebihi 5 MB.", 413)
    filename = "".join(ch for ch in (file.filename or "").replace("\\", "/").rsplit("/", 1)[-1] if ch.isprintable())[
        :160
    ]
    return content, filename


def analysis_row(db, workspace, analysis_id, ready=False):
    row = db.execute("SELECT * FROM analysis WHERE id=? AND workspace_id=?", (analysis_id, workspace)).fetchone()
    if row is None:
        raise missing()
    if ready and row["status"] != "done":
        raise AnalysisError("ANALYSIS_NOT_READY", "Hasil analisis belum tersedia.", 409)
    return row


def metadata(row, result=None):
    return {key: row[key] for key in ("id", "mode", "name", "created_at", "status")} | {
        "error": decode(row["error"]) if row["error"] else None,
        "params": decode(row["params"]),
        "summary": result["summary"] if result else None,
    }


def load_result(db, analysis_id):
    row = db.execute("SELECT result FROM alignment WHERE analysis_id=?", (analysis_id,)).fetchone()
    return decode(row["result"]) if row else None


def load_blast(db, analysis_id):
    row = db.execute("SELECT payload FROM blast_run WHERE analysis_id=?", (analysis_id,)).fetchone()
    if row:
        return decode(row["payload"])
    result = load_result(db, analysis_id)
    if result:
        return demo_blast(result["sequences"])
    return None


def demo_blast(sequences):
    required = {accession for accession, _, _ in SPECIES}
    presets = {item["accession"]: item["organism"] for item in sequences if item["source"] == "preset"}
    example_file = PRESET / "blast_sample.xml"
    if not required.issubset(presets) or not example_file.exists():
        return None
    example = parse_blast_xml(example_file.read_bytes(), presets)
    return dict(example, filename=example_file.name, sample=True)


def record_failure(database, analysis_id, error):
    with database.connect() as db:
        db.execute(
            "UPDATE analysis SET status='error',error=? WHERE id=?",
            (encode({"code": error.code, "message": str(error), "hint": error.hint}), analysis_id),
        )


def finish_analysis(database, analysis_id, sequences, mode, params, uploaded):
    with database.connect() as db:
        db.execute("UPDATE analysis SET status='running' WHERE id=?", (analysis_id,))
    try:
        result = run_analysis(sequences, mode, params, uploaded)
        summary = result["summary"]
        example = demo_blast(sequences)
        with database.connect() as db:
            db.execute(
                "INSERT INTO alignment VALUES (?,?,?,?)",
                (analysis_id, summary["n_seq"], summary["aln_length"], encode(result)),
            )
            if example:
                db.execute("INSERT INTO blast_run VALUES (?,?)", (analysis_id, encode(example)))
            db.execute("UPDATE analysis SET status='done' WHERE id=?", (analysis_id,))
    except AnalysisError as exc:
        record_failure(database, analysis_id, exc)
        raise
    except Exception as exc:
        if isinstance(exc, sqlite3.IntegrityError):
            with database.connect() as db:
                if not db.execute("SELECT 1 FROM analysis WHERE id=?", (analysis_id,)).fetchone():
                    return
        log.exception("Analysis %s failed", analysis_id)
        error = AnalysisError("MSA_FAILED", "Analisis gagal diproses. Coba ulang dengan dataset yang lebih kecil.", 500)
        record_failure(database, analysis_id, error)
        raise error from exc


def run_in_background(*args):
    try:
        finish_analysis(*args)
    except AnalysisError:
        pass  # The status endpoint reports the error saved by finish_analysis.


def start_analysis(database, workspace, sequences, mode, params, name, uploaded, background=None):
    validate_min_seqs(len(sequences))
    fingerprint = input_hash(sequences, params, mode, uploaded, name)
    with database.connect() as db:
        db.execute("INSERT OR IGNORE INTO workspace VALUES (?)", (workspace,))
        if name is None:
            name = {
                "preset": "TP53 · Lima spesies",
                "upload_merge": "TP53 + sekuens unggahan",
                "upload_query": "Analisis FASTA unggahan",
            }[mode]
        cached = db.execute(
            "SELECT * FROM analysis WHERE workspace_id=? AND input_hash=? AND status <> 'error'",
            (workspace, fingerprint),
        ).fetchone()
        if cached:
            return metadata(cached, load_result(db, cached["id"]))
        analysis_id = db.execute(
            "INSERT INTO analysis(workspace_id,name,mode,input_hash,params,status) VALUES (?,?,?,?,?,'pending')",
            (workspace, name, mode, fingerprint, encode(params)),
        ).lastrowid
    args = (database, analysis_id, sequences, mode, params, uploaded)
    if background and uploaded is None and (sum(item["length"] for item in sequences) > 6_000 or len(sequences) > 10):
        background.add_task(run_in_background, *args)
    else:
        finish_analysis(*args)
    with database.connect() as db:
        return metadata(analysis_row(db, workspace, analysis_id), load_result(db, analysis_id))


@router.get("/health")
def health():
    return {"status": "ok"}


@router.get("/datasets/preset")
def preset(database: Db):
    with database.connect() as db:
        return [
            {key: value for key, value in sequence_record(row).items() if key not in {"residues", "aligned"}}
            for row in db.execute("SELECT id,payload FROM sequence WHERE source='preset' ORDER BY id")
        ]


@router.post("/datasets/upload", dependencies=Limited)
def upload_dataset(
    database: Db,
    workspace: Workspace,
    file: Annotated[UploadFile, File()],
    molecule: Annotated[Literal["auto", "dna", "protein"], Form()] = "auto",
):
    raw, filename = read_upload(file, {".fasta", ".fa", ".faa", ".fna", ".txt", ".fas"})
    records = read_fasta(raw, molecule)
    with database.connect() as db:
        db.execute("INSERT OR IGNORE INTO workspace VALUES (?)", (workspace,))
        stored = [save_sequence(db, {**record, "source": "upload"}, workspace) for record in records]
    return {
        "filename": filename,
        "sequences": [
            {key: value for key, value in seq.items() if key not in {"residues", "aligned"}} for seq in stored
        ],
    }


@router.get("/datasets/uploads")
def list_uploads(database: Db, workspace: Workspace):
    with database.connect() as db:
        return [
            {key: value for key, value in sequence_record(row).items() if key not in {"residues", "aligned"}}
            for row in db.execute("SELECT id,payload FROM sequence WHERE workspace_id=? ORDER BY id", (workspace,))
        ]


@router.delete("/sequences/{sequence_id}", status_code=204)
def delete_sequence(sequence_id: int, database: Db, workspace: Workspace):
    with database.connect() as db:
        if not db.execute("DELETE FROM sequence WHERE id=? AND workspace_id=?", (sequence_id, workspace)).rowcount:
            raise missing()


@router.delete("/workspace", status_code=204)
def clear_workspace(database: Db, workspace: Workspace):
    with database.connect() as db:
        db.execute("DELETE FROM workspace WHERE id=?", (workspace,))


@router.post("/analyses", dependencies=Limited)
def create_analysis(payload: AnalysisRequest, database: Db, workspace: Workspace, background: BackgroundTasks):
    ids = list(dict.fromkeys(payload.sequence_ids))
    with database.connect() as db:
        records = {
            row["id"]: sequence_record(row)
            for row in db.execute(
                "SELECT id,payload FROM sequence WHERE workspace_id IS NULL OR workspace_id=? ORDER BY id", (workspace,)
            )
        }
    if any(i not in records for i in ids):
        raise missing()
    presets = [key for key, item in records.items() if item["source"] == "preset"]
    if payload.mode == "preset":
        if any(i not in presets for i in ids):
            raise AnalysisError("INVALID_DATASET", "Mode dataset TP53 hanya menerima sekuens preset.")
        ids = ids or presets
    elif payload.mode == "upload_merge":
        ids = list(dict.fromkeys([*presets, *ids]))
    sequences = [records[i] for i in ids]
    rows = [item["aligned"] for item in sequences]
    uploaded = (
        rows
        if rows
        and len(set(map(len, rows))) == 1
        and any("-" in row for row in rows)
        and all(item["molecule"] == "protein" for item in sequences)
        else None
    )
    return start_analysis(
        database, workspace, sequences, payload.mode, payload.params.model_dump(), payload.name, uploaded, background
    )


@router.get("/analyses")
def list_analyses(database: Db, workspace: Workspace):
    with database.connect() as db:
        rows = db.execute(
            "SELECT a.*, json_extract(al.result, '$.summary') AS summary FROM analysis a LEFT JOIN alignment al ON al.analysis_id=a.id WHERE workspace_id=? ORDER BY id DESC",
            (workspace,),
        )
        return [metadata(row) | {"summary": decode(row["summary"]) if row["summary"] else None} for row in rows]


@router.get("/analyses/{analysis_id}")
def get_analysis(analysis_id: int, database: Db, workspace: Workspace):
    with database.connect() as db:
        row = analysis_row(db, workspace, analysis_id)
        return metadata(row, load_result(db, analysis_id))


@router.get("/analyses/{analysis_id}/result")
def get_result(analysis_id: int, database: Db, workspace: Workspace):
    with database.connect() as db:
        row = analysis_row(db, workspace, analysis_id, ready=True)
        result = load_result(db, analysis_id)
        return {**result, "analysis": metadata(row, result), "blast": load_blast(db, analysis_id)}


@router.delete("/analyses/{analysis_id}", status_code=204)
def delete_analysis(analysis_id: int, database: Db, workspace: Workspace):
    with database.connect() as db:
        if not db.execute("DELETE FROM analysis WHERE id=? AND workspace_id=?", (analysis_id, workspace)).rowcount:
            raise missing()


@router.post("/analyses/{analysis_id}/duplicate", status_code=201)
def duplicate_analysis(analysis_id: int, database: Db, workspace: Workspace):
    with database.connect() as db:
        row = analysis_row(db, workspace, analysis_id, ready=True)
        new_id = db.execute(
            "INSERT INTO analysis(workspace_id,name,mode,params,status) VALUES (?,?,?,?,'done')",
            (workspace, f"{row['name'][:101]} (salinan)", row["mode"], row["params"]),
        ).lastrowid
        db.execute(
            "INSERT INTO alignment SELECT ?, n_seq, aln_length, result FROM alignment WHERE analysis_id=?",
            (new_id, analysis_id),
        )
        db.execute("INSERT INTO blast_run SELECT ?, payload FROM blast_run WHERE analysis_id=?", (new_id, analysis_id))
        return metadata(analysis_row(db, workspace, new_id), load_result(db, new_id))


@router.post("/analyses/{analysis_id}/blast", dependencies=Limited)
def upload_blast(analysis_id: int, database: Db, workspace: Workspace, file: Annotated[UploadFile, File()]):
    raw, filename = read_upload(file, {".xml"})
    with database.connect() as db:
        analysis_row(db, workspace, analysis_id, ready=True)
        result = load_result(db, analysis_id)
        parsed = parse_blast_xml(
            raw, {item["accession"]: item["organism"] for item in result["sequences"] if item["organism"]}
        )
        parsed.update(filename=filename, sample=False)
        db.execute("INSERT OR REPLACE INTO blast_run VALUES (?,?)", (analysis_id, encode(parsed)))
        return parsed


@router.get("/analyses/{analysis_id}/blast")
def get_blast(
    analysis_id: int,
    database: Db,
    workspace: Workspace,
    evalue: Annotated[float | None, Query(ge=0, allow_inf_nan=False)] = None,
    organism: str = "",
):
    with database.connect() as db:
        analysis_row(db, workspace, analysis_id, ready=True)
        result = load_blast(db, analysis_id)
    if result and (evalue is not None or organism):
        for query in result["queries"]:
            query["hits"] = [
                hit
                for hit in query["hits"]
                if (evalue is None or hit["evalue"] <= evalue) and organism.casefold() in hit["organism"].casefold()
            ]
    return result


@router.post("/analyses/{analysis_id}/msa/upload", dependencies=Limited)
def upload_msa(analysis_id: int, database: Db, workspace: Workspace, file: Annotated[UploadFile, File()]):
    with database.connect() as db:
        old = analysis_row(db, workspace, analysis_id, ready=True)
    return save_msa_upload(database, workspace, file, decode(old["params"]))


@router.post("/alignments/upload", dependencies=Limited)
def upload_standalone_msa(database: Db, workspace: Workspace, file: Annotated[UploadFile, File()]):
    return save_msa_upload(database, workspace, file, Parameters().model_dump())


def save_msa_upload(database, workspace, file, parameters):
    raw, filename = read_upload(file, {".fasta", ".fa", ".faa", ".txt", ".fas"})
    records = read_fasta(raw, "protein")
    validate_min_seqs(len(records))
    rows = [item["aligned"] for item in records]
    if len(set(map(len, rows))) != 1:
        raise AnalysisError("UNALIGNED_LENGTH", "Semua baris MSA harus mempunyai panjang yang sama.")
    with database.connect() as db:
        db.execute("INSERT OR IGNORE INTO workspace VALUES (?)", (workspace,))
        sequences = [save_sequence(db, {**record, "source": "upload"}, workspace) for record in records]
        if len({item["id"] for item in sequences}) != len(sequences):
            raise AnalysisError(
                "INVALID_FASTA", "Setiap baris MSA harus memiliki header yang membedakannya dari baris duplikat."
            )
    return start_analysis(database, workspace, sequences, "upload_query", parameters, f"MSA · {filename[:100]}", rows)


@router.get("/analyses/{analysis_id}/conservation")
def conservation(
    analysis_id: int,
    database: Db,
    workspace: Workspace,
    window: int = 1,
    metric: Literal["identity", "identity_nogap", "entropy"] = "identity",
):
    if window not in {1, 5, 11}:
        raise AnalysisError("INVALID_REQUEST", "Pilih jendela 1, 5, atau 11 kolom.")
    result = read_result(database, workspace, analysis_id)
    values = smooth([column[metric] for column in result["columns"]], window)
    return {
        "values": values,
        "metric": metric,
        "window": window,
        "columns": result["columns"],
        "domains": result["annotations"]["domains"],
        "hotspots": result["annotations"]["hotspots"],
    }


def read_result(database, workspace, analysis_id):
    with database.connect() as db:
        analysis_row(db, workspace, analysis_id, ready=True)
        return load_result(db, analysis_id)


@router.get("/analyses/{analysis_id}/columns")
def columns(
    analysis_id: int,
    database: Db,
    workspace: Workspace,
    start: Annotated[int, Query(ge=1)] = 1,
    end: Annotated[int | None, Query(ge=1)] = None,
):
    result = read_result(database, workspace, analysis_id)
    columns = result["columns"][start - 1 : end]
    return [
        {
            **col,
            "residues": [
                {"id": seq["id"], "letter": row[col["col"] - 1], "position": positions[col["col"] - 1]}
                for seq, row, positions in zip(result["sequences"], result["rows"], result["positions"])
            ],
        }
        for col in columns
    ]


def result_view(
    analysis_id: int,
    view: Literal["msa", "gaps", "identity-matrix", "tree", "hotspots", "structure-map", "insights"],
    database: Db,
    workspace: Workspace,
):
    result = read_result(database, workspace, analysis_id)
    if view == "msa":
        return {key: result[key] for key in ("sequences", "rows", "positions", "summary")}
    if view in {"hotspots", "structure-map"}:
        return result["annotations"][view.replace("-", "_")]
    return result[view.replace("-", "_")]


def triplet_indices(result, sequence_ids):
    lookup = {}
    for index, seq in enumerate(result["sequences"]):
        lookup.setdefault(seq["id"], index)
    ids = set(sequence_ids)
    if len(ids) != 3 or not ids <= lookup.keys():
        raise AnalysisError("INVALID_TRIPLET", "Pilih tepat tiga sekuens berbeda dari analisis ini.")
    return sorted(lookup[i] for i in ids)


@router.post("/analyses/{analysis_id}/triplet")
def compare_triplet(analysis_id: int, payload: TripletRequest, database: Db, workspace: Workspace):
    result = read_result(database, workspace, analysis_id)
    indices = triplet_indices(result, payload.sequence_ids)
    key = encode([indices, payload.realign])
    with database.connect() as db:
        cached = db.execute(
            "SELECT payload FROM triplet_result WHERE analysis_id=? AND cache_key=?", (analysis_id, key)
        ).fetchone()
        if cached:
            return decode(cached["payload"])
    trio = selected_triplet(result, indices, payload.realign)
    with database.connect() as db:
        db.execute(
            "INSERT OR IGNORE INTO triplet_result SELECT ?,?,? WHERE EXISTS (SELECT 1 FROM alignment WHERE analysis_id=?)",
            (analysis_id, key, encode(trio), analysis_id),
        )
    return trio


@router.get("/analyses/{analysis_id}/triplet/ranking")
def triplet_ranking(analysis_id: int, database: Db, workspace: Workspace):
    return read_result(database, workspace, analysis_id)["ranking"]


@router.get("/structures")
def list_structures(database: Db):
    with database.connect() as db:
        return [decode(row["payload"]) for row in db.execute("SELECT payload FROM structure ORDER BY name")]


@router.get("/structures/{name}")
def get_structure(name: str, database: Db):
    with database.connect() as db:
        row = db.execute("SELECT payload FROM structure WHERE name=?", (name,)).fetchone()
    if not row:
        raise missing()
    asset = STATIC / "structures" / decode(row["payload"])["filename"]
    return FileResponse(
        asset,
        media_type="text/plain" if asset.suffix == ".pdb" else "application/octet-stream",
        headers={"Cache-Control": "public, max-age=86400"},
    )


@router.post("/analyses/{analysis_id}/report", dependencies=Limited)
def report(analysis_id: int, database: Db, workspace: Workspace, payload: ReportRequest | None = None):
    payload = payload or ReportRequest()
    with database.connect() as db:
        row = analysis_row(db, workspace, analysis_id, ready=True)
        result, blast = load_result(db, analysis_id), load_blast(db, analysis_id)
        indices = triplet_indices(result, payload.sequence_ids) if payload.sequence_ids else [0, 1, 2]
        cache_key = hashlib.sha256(encode([blast, indices, payload.realign, payload.snapshot]).encode()).hexdigest()
        cached = db.execute(
            "SELECT pdf FROM report WHERE analysis_id=? AND cache_key=?", (analysis_id, cache_key)
        ).fetchone()
    if cached:
        data = cached["pdf"]
    else:
        image = snapshot(payload.snapshot)
        trio = selected_triplet(result, indices, payload.realign)
        data = generate_pdf(metadata(row, result), result, blast, trio, image, SOURCES)
        with database.connect() as db:
            db.execute(
                "INSERT OR REPLACE INTO report SELECT ?,?,? WHERE EXISTS (SELECT 1 FROM alignment WHERE analysis_id=?)",
                (analysis_id, cache_key, data, analysis_id),
            )
    return attachment(data, "application/pdf", analysis_id, "pdf")


@router.get("/analyses/{analysis_id}/export")
def download(analysis_id: int, format: Literal["csv", "fasta", "json"], database: Db, workspace: Workspace):
    with database.connect() as db:
        analysis_row(db, workspace, analysis_id, ready=True)
        result, blast = load_result(db, analysis_id), load_blast(db, analysis_id)
    data, media_type = export(result, blast, format)
    return attachment(data, media_type, analysis_id, format)


def attachment(data, media_type, analysis_id, extension):
    return Response(
        data,
        media_type=media_type,
        headers={"Content-Disposition": f'attachment; filename="tp53-analisis-{analysis_id}.{extension}"'},
    )


router.add_api_route("/analyses/{analysis_id}/{view}", result_view, methods=["GET"])
