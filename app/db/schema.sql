PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS workspace (
    id TEXT PRIMARY KEY
);
CREATE TABLE IF NOT EXISTS sequence (
    id INTEGER PRIMARY KEY,
    workspace_id TEXT REFERENCES workspace(id) ON DELETE CASCADE,
    source TEXT NOT NULL CHECK (source IN ('preset','upload')),
    checksum TEXT NOT NULL,
    label TEXT NOT NULL,
    payload TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS sequence_unique ON sequence(COALESCE(workspace_id, ''), checksum, label);
CREATE UNIQUE INDEX IF NOT EXISTS preset_accession ON sequence(json_extract(payload, '$.accession')) WHERE source = 'preset';

CREATE TABLE IF NOT EXISTS analysis (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    workspace_id TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    mode TEXT NOT NULL CHECK (mode IN ('preset','upload_merge','upload_query')),
    input_hash TEXT,
    params TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending','running','done','error')),
    error TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS analysis_cache ON analysis(workspace_id, input_hash) WHERE input_hash IS NOT NULL AND status <> 'error';
CREATE INDEX IF NOT EXISTS analysis_history ON analysis(workspace_id, id DESC);
CREATE TABLE IF NOT EXISTS alignment (
    analysis_id INTEGER PRIMARY KEY REFERENCES analysis(id) ON DELETE CASCADE,
    n_seq INTEGER NOT NULL CHECK (n_seq >= 3),
    aln_length INTEGER NOT NULL CHECK (aln_length > 0),
    result TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS blast_run (
    analysis_id INTEGER PRIMARY KEY REFERENCES analysis(id) ON DELETE CASCADE,
    payload TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS feature (
    name TEXT PRIMARY KEY,
    payload TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS structure (
    name TEXT PRIMARY KEY,
    payload TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS triplet_result (
    analysis_id INTEGER NOT NULL REFERENCES alignment(analysis_id) ON DELETE CASCADE,
    cache_key TEXT NOT NULL,
    payload TEXT NOT NULL,
    PRIMARY KEY (analysis_id, cache_key)
);
CREATE TABLE IF NOT EXISTS report (
    analysis_id INTEGER PRIMARY KEY REFERENCES alignment(analysis_id) ON DELETE CASCADE,
    cache_key TEXT NOT NULL,
    pdf BLOB NOT NULL
);
