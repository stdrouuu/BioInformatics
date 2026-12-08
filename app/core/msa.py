import shutil
import subprocess
from io import StringIO
from itertools import combinations

from Bio import SeqIO
from Bio.Align import PairwiseAligner, substitution_matrices

from app.config import MAX_ALIGNMENT_CELLS, MAX_PAIRWISE_WORK, MAX_SEQUENCES
from app.core.errors import AnalysisError

BLOSUM = substitution_matrices.load("BLOSUM62")


def validate_min_seqs(count):
    if count < 3:
        raise AnalysisError(
            "MIN_SEQUENCES",
            f"Minimal 3 sekuens diperlukan untuk MSA. Kamu memilih {count}.",
            hint="Tambahkan sekuens atau pakai data contoh.",
        )
    if count > MAX_SEQUENCES:
        raise AnalysisError("MSA_FAILED", f"Maksimal {MAX_SEQUENCES} sekuens per analisis.")


def drop_all_gap(rows):
    return ["".join(row) for row in zip(*(col for col in zip(*rows) if set(col) != {"-"}))]


def build_msa(sequences, method="auto", uploaded=None):
    validate_min_seqs(len(sequences))
    if uploaded is None:
        if (
            sum(len(sequences[a]) * len(sequences[b]) for a, b in combinations(range(len(sequences)), 2))
            > MAX_PAIRWISE_WORK
        ):
            raise AnalysisError(
                "MSA_FAILED", "Dataset terlalu besar untuk alignment otomatis. Unggah MSA yang sudah disejajarkan."
            )
        rows = None
        if method in {"auto", "mafft"}:
            rows = run_mafft(sequences)
        if rows is None:
            rows = center_star(sequences)
            method = "center_star"
        else:
            method = "mafft"
    else:
        rows = uploaded
        method = "uploaded"
        if len(rows) != len(sequences) or len(set(map(len, rows))) != 1:
            raise AnalysisError("UNALIGNED_LENGTH", "Semua baris MSA harus mempunyai panjang yang sama.")
    if [row.replace("-", "") for row in rows] != sequences:
        raise AnalysisError("MSA_FAILED", "Isi hasil alignment berbeda dari sekuens asal.")
    rows = drop_all_gap(rows)
    if len(rows) * len(rows[0]) > MAX_ALIGNMENT_CELLS:
        raise AnalysisError("MSA_FAILED", "Alignment melebihi batas 40.000 sel. Kurangi panjang atau jumlah sekuens.")
    return rows, method


def run_mafft(sequences):
    executable = shutil.which("mafft")
    if not executable:
        return None
    fasta = "".join(f">s{index}\n{seq}\n" for index, seq in enumerate(sequences))
    try:
        result = subprocess.run(
            [executable, "--amino", "--auto", "--quiet", "-"],
            input=fasta,
            capture_output=True,
            text=True,
            timeout=60,
            check=True,
        )
        rows = {record.id: str(record.seq).upper() for record in SeqIO.parse(StringIO(result.stdout), "fasta")}
        aligned = [rows[f"s{index}"] for index in range(len(sequences))]
        if len(set(map(len, aligned))) == 1 and [row.replace("-", "") for row in aligned] == sequences:
            return aligned
    except (OSError, subprocess.SubprocessError, KeyError, ValueError):
        pass
    return None


def substitute_score(left, right):
    return float(BLOSUM[left if left in BLOSUM.alphabet else "X", right if right in BLOSUM.alphabet else "X"])


def center_star(sequences):
    aligner = PairwiseAligner(mode="global", substitution_matrix=BLOSUM, open_gap_score=-10, extend_gap_score=-0.5)
    normalized = ["".join(ch if ch in BLOSUM.alphabet else "X" for ch in seq) for seq in sequences]
    scores = [0.0] * len(sequences)
    for i, j in combinations(range(len(sequences)), 2):
        score = aligner.score(normalized[i], normalized[j])
        scores[i] += score
        scores[j] += score
    center = max(range(len(scores)), key=scores.__getitem__)
    center_length = len(sequences[center])
    insertions = []
    matches = []
    for i, sequence in enumerate(sequences):
        slots = [""] * (center_length + 1)
        mapped = list(sequence) if i == center else ["-"] * center_length
        if i != center:
            coordinates = aligner.align(normalized[center], normalized[i])[0].coordinates
            for (x, y), (end_x, end_y) in zip(coordinates.T, coordinates.T[1:]):
                if x == end_x:
                    slots[x] += sequence[y:end_y]
                elif y != end_y:
                    mapped[x:end_x] = sequence[y:end_y]
        insertions.append(slots)
        matches.append(mapped + [""])
    widths = [max(map(len, slot)) for slot in zip(*insertions)]
    return [
        "".join(slot.ljust(width, "-") + aa for slot, width, aa in zip(slots, widths, mapped))
        for slots, mapped in zip(insertions, matches)
    ]
