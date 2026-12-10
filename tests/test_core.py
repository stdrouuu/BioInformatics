from io import BytesIO

import pytest
from PIL import Image

from app.config import PRESET
from app.core.blast_parser import parse_blast_xml
from app.core.compare import identity_matrix, rank_triplets, triplet
from app.core.conservation import column_stats, smooth
from app.core.errors import AnalysisError
from app.core.fasta import read_fasta, translate_longest_orf
from app.core.gaps import column_to_residue, gap_summary
from app.core.msa import build_msa
from app.core.report import snapshot


@pytest.mark.parametrize("raw", [b"\xff\x00", b"", b"ACGT", b">\nACGT", b">seq\nAP@S", b">seq\nA*CD", b">seq\n----"])
def test_invalid_fasta(raw):
    with pytest.raises(AnalysisError, match=".+") as err:
        read_fasta(raw)
    assert err.value.code == "INVALID_FASTA"


def test_fasta_metadata_and_normalization():
    source = b">sp|TEST|EXAMPLE test protein OS=Homo sapiens GN=TP53\r\n 1xAv P* \r\n>spike|Canis lupus|p53\nACDE\n"
    first, second = read_fasta(source)
    assert first["residues"] == "XAVP" and first["mass"] is None
    assert (first["organism"], first["accession"], first["molecule"]) == ("Homo sapiens", "TEST", "protein")
    assert second["organism"] == "Canis lupus"
    assert second["mass"] > 0
    assert read_fasta(">record\nACGU", "dna")[0]["gc"] == 0.5
    assert translate_longest_orf("TTATTTCAT") == ("MK", "-1")
    with pytest.raises(
        AnalysisError,
        match="No ORF with an ATG start codon was found",
    ):
        translate_longest_orf("CCCCCCCC")


def test_alignment_preserves_each_input():
    sequences = ["MELVAIK", "MAAAELVAIK", "MELVAFKCY", "MELAIK"]
    rows, method = build_msa(sequences, "center_star")
    assert method == "center_star"
    assert [row.replace("-", "") for row in rows] == sequences
    assert len(set(map(len, rows))) == 1
    assert all(set(col) != {"-"} for col in zip(*rows))
    rows, method = build_msa(["MA", "VA", "DA"], uploaded=["M-A", "V-A", "D-A"])
    assert rows == ["MA", "VA", "DA"] and method == "uploaded"
    for seqs, aligned, expected in [
        (["A", "B"], None, "MIN_SEQUENCES"),
        (["A", "B", "C"], ["A-", "B", "C-"], "UNALIGNED_LENGTH"),
        (["A", "B", "C"], ["D", "B", "C"], "MSA_FAILED"),
    ]:
        with pytest.raises(AnalysisError) as err:
            build_msa(seqs, uploaded=aligned)
        assert err.value.code == expected


def test_gap_positions_and_conservation_categories():
    text = "--AC--G-"
    result = gap_summary(text)
    assert result["total_gap_len"] == 5
    assert [(x["col_start"], x["col_end"], x["after_residue"], x["kind"]) for x in result["segments"]] == [
        (1, 2, 0, "N-terminal"),
        (5, 6, 2, "internal"),
        (8, 8, 3, "C-terminal"),
    ]
    assert column_to_residue(text) == [None, None, 1, 2, None, None, 3, None]
    stat = column_stats(["AAAAX", "A-VW-", "AAACI", "AAAA-"])
    assert [item["col_class"] for item in stat] == [
        "identical",
        "identical_except_gap",
        "conserved_class",
        "variable",
        "gap_dominant",
    ]
    assert stat[1]["identity"] == 0.75 and stat[1]["identity_nogap"] == 1
    assert stat[2]["entropy"] > 0
    assert smooth([0, 1, 1], 5) == pytest.approx([2 / 3] * 3)


def test_triplet_excludes_all_gap_columns_but_preserves_global_mapping():
    rows = ["AA-PE", "AV-PE", "AA-P-", "AQKP-"]
    result = triplet(rows, [0, 1, 2], {"domains": [], "hotspots": []})
    assert result["columns"] == [1, 2, 4, 5]
    assert result["identical_all"] == 2 and result["identical_fraction"] == 0.5
    assert result["gaps"][2]["segments"][0]["global_columns"] == [5]
    assert result["closest"][0]["indices"] == [0, 2]
    assert result["ranges"][1]["global_columns"] == [4]
    ranking = rank_triplets(rows, identity_matrix(rows))
    assert len(ranking) == 4
    assert len({item["indices"] for item in ranking}) == 4


def test_blast_example_and_rejected_xml():
    data = parse_blast_xml((PRESET / "blast_sample.xml").read_bytes())
    hits = data["queries"][0]["hits"]
    assert len(hits) == 5 and data["program"] == "blastp"
    assert hits[0]["identity_pct"] == 1 and hits[0]["query_cover"] == 1
    assert any(item["hits"] for item in data["queries"])
    for xml in (
        b"<broken",
        b"<different/>",
        b'<!DOCTYPE BlastOutput [<!ENTITY sample "ignored">]><BlastOutput>&sample;</BlastOutput>',
    ):
        with pytest.raises(AnalysisError) as error:
            parse_blast_xml(xml)
        assert error.value.code == "INVALID_BLAST_XML"


def test_snapshot_validates_png():
    import base64

    buffer = BytesIO()
    Image.new("RGB", (10, 10), "white").save(buffer, "PNG")
    data = buffer.getvalue()
    assert snapshot(f"data:image/png;base64,{base64.b64encode(data).decode()}") == data
    with pytest.raises(AnalysisError, match="The snapshot must be a PNG"):
        snapshot("no")
