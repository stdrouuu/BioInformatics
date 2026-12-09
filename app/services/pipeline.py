import hashlib
import json

from Bio import SeqIO

from app.config import DATA, PRESET
from app.core.annotation import build_insights, map_annotations
from app.core.compare import identity_matrix, make_tree, rank_triplets, triplet
from app.core.conservation import column_stats
from app.core.errors import AnalysisError
from app.core.fasta import translate_longest_orf
from app.core.gaps import column_to_residue, gap_summary
from app.core.msa import build_msa, validate_min_seqs

FEATURES = json.loads((DATA / "annotations" / "tp53_features.json").read_text(encoding="utf-8"))
SPECIES = (
    ("P04637", "Manusia", "#7165f7"),
    ("XP_016786959.2", "Simpanse", "#d7802d"),
    ("P02340", "Mencit", "#258c72"),
    ("P10361", "Tikus", "#a05cc5"),
    ("P67939", "Sapi", "#ce6560"),
)


def input_hash(sequences, options, mode, uploaded, name):
    value = [
        4,
        mode,
        name,
        [(item["id"], item["residues"], item["molecule"], item["label"], item["description"]) for item in sequences],
        options,
        uploaded,
    ]
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


def run_analysis(sequences, mode, options, uploaded=None):
    validate_min_seqs(len(sequences))
    warnings = []
    translated = []
    proteins = []
    for item in sequences:
        protein = item["residues"]
        metadata = {}
        if item["molecule"] == "dna":
            if uploaded is not None:
                raise AnalysisError(
                    "INVALID_FASTA",
                    "MSA unggahan harus berisi protein. Untuk DNA, gunakan alignment otomatis dengan penerjemahan ORF.",
                )
            protein, frame = translate_longest_orf(protein)
            metadata = {"orf_frame": frame, "protein_length": len(protein)}
            warnings.append(
                f"{item['label']} diterjemahkan memakai ORF terpanjang (kerangka {frame}, {len(protein)} aa)."
            )
        proteins.append(protein)
        translated.append(
            {**{key: value for key, value in item.items() if key not in {"residues", "aligned"}}, **metadata}
        )
    precomputed = False
    if mode == "preset" and options["msa_method"] == "auto" and uploaded is None:
        preset_path = PRESET / "tp53_5species.msa.fasta"
        if preset_path.exists():
            by_id = {}
            for record in SeqIO.parse(preset_path, "fasta"):
                fields = record.id.split("|")
                accession = fields[1] if fields[0] in {"sp", "tr"} and len(fields) == 3 else fields[0]
                by_id[accession] = str(record.seq)
            if all(seq["accession"] in by_id for seq in sequences):
                uploaded = [by_id[seq["accession"]] for seq in sequences]
                precomputed = True
    rows, method = build_msa(proteins, options["msa_method"], uploaded)
    if precomputed:
        method = "preset"
    positions = [column_to_residue(row) for row in rows]
    stats = column_stats(rows)
    matrix = identity_matrix(rows)
    human_protein = str(SeqIO.read(PRESET / "P04637.fasta", "fasta").seq)
    reference = next((i for i, protein in enumerate(proteins) if protein == human_protein), None)
    eligible = [False] * len(sequences)
    if reference is None:
        warnings.append("Anotasi TP53 manusia tersedia jika referensi kanonik P04637 ikut dalam alignment.")
    else:
        for i, seq in enumerate(sequences):
            pair = matrix[reference][i]
            eligible[i] = seq["source"] == "preset" or (
                pair["identity"] >= 0.4 and pair["overlap"] >= len(human_protein) * 0.4
            )
            if not eligible[i]:
                warnings.append(
                    f"{seq['label']}: anotasi hotspot dibatasi karena identitas atau cakupan terhadap P04637 di bawah 40%."
                )
    annotations = map_annotations(rows, positions, stats, reference, FEATURES, eligible)
    summary, insights = build_insights(stats, annotations, len(sequences))
    summary["method"] = method
    return {
        "sequences": translated,
        "rows": rows,
        "positions": positions,
        "columns": stats,
        "annotations": annotations,
        "gaps": [gap_summary(row) for row in rows],
        "identity_matrix": matrix,
        "tree": make_tree(matrix, translated),
        "ranking": rank_triplets(rows, matrix),
        "summary": summary,
        "insights": insights,
        "warnings": warnings,
    }


def selected_triplet(result, indices, realign):
    if not realign:
        return triplet(result["rows"], indices, result["annotations"])
    proteins = [result["rows"][i].replace("-", "") for i in indices]
    rows, method = build_msa(proteins)
    ref = result["annotations"]["reference_index"]
    global_columns = [None] * len(rows[0])
    if ref in indices:
        human = {col["human_pos"]: col["col"] for col in result["columns"] if col["human_pos"] is not None}
        global_columns = [human.get(pos) for pos in column_to_residue(rows[indices.index(ref)])]
    subset = triplet(rows, [0, 1, 2], result["annotations"], global_columns)
    subset.update(indices=indices, realigned=True, method=method)
    for pair in subset["pairs"]:
        pair["indices"] = [indices[i] for i in pair["indices"]]
    subset["outliers"] = [indices[i] for i in subset["outliers"]]
    return subset
