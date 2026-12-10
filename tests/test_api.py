import sqlite3
from io import BytesIO
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from pypdf import PdfReader

from app.config import PRESET
from app.db.database import Database
from app.main import create_app


def workspace():
    return {"X-Workspace-Id": str(uuid4())}


@pytest.fixture
def client(tmp_path):
    path = tmp_path / "test.db"
    with TestClient(create_app(path), headers=workspace()) as http:
        yield http, path


def test_preset_golden_example_and_cache(client):
    http, _ = client
    assert http.get("/api/health").json() == {"status": "ok"}
    presets = http.get("/api/datasets/preset").json()
    assert [(seq["accession"], seq["length"]) for seq in presets] == [
        ("P04637", 393),
        ("K7B1Z3", 393),
        ("P02340", 390),
        ("P10361", 391),
        ("P67939", 386),
    ]
    request = http.post("/api/analyses", json={"mode": "preset"})
    assert request.status_code == 200, request.text
    summary = request.json()["summary"]
    assert summary["aln_length"] == 400 and summary["fully_identical_columns"] == 263
    assert summary["mean_identity_dbd"] > summary["mean_identity_other"]
    analysis_id = request.json()["id"]
    root = f"/api/analyses/{analysis_id}"
    result = http.get(root + "/result").json()
    assert result["blast"]["sample"] and len(result["blast"]["queries"][0]["hits"]) == 5
    assert result["identity_matrix"][0][1]["identity"] > 0.95
    assert result["identity_matrix"][2][3]["identity"] > 0.85
    assert all(
        spot["pos"] == result["columns"][spot["col"] - 1]["human_pos"]
        and spot["ref"] == result["rows"][0][spot["col"] - 1]
        for spot in result["annotations"]["hotspots"]
    )
    assert result["annotations"]["hotspots"][0]["residues"][2]["pos"] == 172
    assert len(http.get(root + "/triplet/ranking").json()) == 10
    assert http.get(root + "/tree").json()["newick"].endswith(";")
    assert http.get(root + "/conservation?metric=entropy&window=11").status_code == 200
    assert http.get(root + "/conservation?window=3").status_code == 422
    assert len(http.get(root + "/columns?start=180&end=182").json()) == 3
    assert len(http.get("/api/structures").json()) == 2
    assert http.get("/api/structures/AF-P04637-F1").content.startswith(b"HEADER")
    assert http.post("/api/analyses", json={"mode": "preset"}).json()["id"] == analysis_id

    ids = [item["id"] for item in presets[:3]]
    trio = http.post(root + "/triplet", json={"sequence_ids": ids}).json()
    assert trio["identical_all"] > 290 and trio["closest"][0]["indices"] == [0, 1]
    assert http.post(root + "/triplet", json={"sequence_ids": [ids[0]] * 3}).status_code == 422
    realigned = http.post(root + "/triplet", json={"sequence_ids": ids, "realign": True}).json()
    assert realigned["realigned"] and len(realigned["columns"]) == realigned["length"]


def test_upload_validation_compare_and_export(client):
    http, _ = client
    response = http.post("/api/datasets/upload", files={"file": ("bad.fa", b">bad\nAC@P")})
    assert response.status_code == 422 and response.json()["error"]["code"] == "INVALID_FASTA"
    response = http.post("/api/datasets/upload", files={"file": ("own.fa", b">one\nMEQPGKK\n>two\nMAAAHGG")})
    records = response.json()["sequences"]
    ids = [record["id"] for record in records]
    response = http.post("/api/analyses", json={"mode": "upload_query", "sequence_ids": ids})
    assert response.status_code == 422 and response.json()["error"]["code"] == "MIN_SEQUENCES"
    response = http.post("/api/analyses", json={"mode": "upload_merge", "sequence_ids": ids[:1]})
    assert response.status_code == 200, response.text
    assert response.json()["summary"]["n_seq"] == 6
    result_path = f"/api/analyses/{response.json()['id']}"
    for fmt, beginning in [("csv", b"col,human_pos,"), ("fasta", b">"), ("json", b"{")]:
        export = http.get(result_path + f"/export?format={fmt}")
        assert export.status_code == 200 and export.content.startswith(beginning)
        assert export.headers["content-disposition"].endswith(f'.{fmt}"')
    response = http.post(result_path + "/blast", files={"file": ("bad.xml", b"<garbled")})
    assert response.status_code == 422 and response.json()["error"]["code"] == "INVALID_BLAST_XML"
    response = http.post(
        result_path + "/blast", files={"file": ("local.xml", (PRESET / "blast_sample.xml").read_bytes())}
    )
    assert response.status_code == 200 and response.json()["sample"] is False
    assert len(http.get(result_path + "/blast?organism=Mus").json()["queries"][0]["hits"]) == 1
    report = http.post(result_path + "/report")
    assert report.headers["content-type"] == "application/pdf" and report.content.startswith(b"%PDF")
    pdf_text = "\n".join(page.extract_text() for page in PdfReader(BytesIO(report.content)).pages)
    for heading in [
        "Dataset",
        "BLAST XML",
        "Multiple sequence alignment and gaps",
        "Residue conservation and hotspots",
        "Three-sequence comparison",
        "Findings",
    ]:
        assert heading in pdf_text
    assert http.post(result_path + "/report").content == report.content


def test_msa_upload_workspace_isolation_and_reopen(client):
    http, path = client
    aligned = b">a\nMELK\n>b\nME-K\n>c\nMELK\n"
    response = http.post("/api/alignments/upload", files={"file": ("three.msa.fasta", aligned)})
    assert response.status_code == 200 and response.json()["summary"]["method"] == "uploaded"
    result_id = response.json()["id"]
    url = f"/api/analyses/{result_id}"
    assert http.get(url, headers=workspace()).status_code == 404
    assert http.get(url + "/msa").json()["rows"] == ["MELK", "ME-K", "MELK"]
    assert http.get(url + "/structure-map").json() == {}
    response = http.post(url + "/msa/upload", files={"file": ("unequal.fasta", b">a\nMA\n>b\nM\n>c\nMA")})
    assert response.status_code == 422 and response.json()["error"]["code"] == "UNALIGNED_LENGTH"
    assert http.post(url + "/duplicate").status_code == 201
    with TestClient(create_app(path), headers=dict(http.headers)) as reopened:
        assert len(reopened.get("/api/analyses").json()) == 2
        assert reopened.delete(url).status_code == 204
        assert reopened.get(url).status_code == 404
        assert reopened.delete("/api/workspace").status_code == 204
        assert reopened.get("/api/analyses").json() == []

    db = Database(path)
    with pytest.raises(sqlite3.IntegrityError, match="n_seq"):
        with db.connect() as conn:
            conn.execute("INSERT INTO alignment VALUES (1,2,5,'{}')")
