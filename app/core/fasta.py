import re
from collections import Counter
from io import StringIO

from Bio import SeqIO
from Bio.Seq import Seq
from Bio.SeqUtils import molecular_weight

from app.config import MAX_RECORD_LENGTH, MAX_SEQUENCES
from app.core.errors import AnalysisError

PROTEIN = set("ACDEFGHIKLMNPQRSTVWYXBZJUO")
DNA = set("ACGTURYSWKMBDHVN")


def read_fasta(raw, molecule="auto"):
    if molecule not in {"auto", "dna", "protein"}:
        raise AnalysisError("INVALID_FASTA", "Choose a valid sequence type.")
    try:
        content = raw.decode("utf-8-sig") if isinstance(raw, bytes) else raw
    except UnicodeDecodeError as exc:
        raise AnalysisError("INVALID_FASTA", "Save the FASTA file as UTF-8 text.") from exc

    cleaned = []
    for number, line in enumerate(content.splitlines(), 1):
        line = line.strip()
        if not line:
            continue
        if line.startswith(">"):
            if not line[1:].strip() or len(line) > 300:
                raise AnalysisError("INVALID_FASTA", f"Invalid FASTA header on line {number}.")
            cleaned.append(line)
        else:
            residues = re.sub(r"[\s0-9]", "", line).upper()
            if not cleaned or set(residues) - (PROTEIN | {"-", "*"}):
                raise AnalysisError(
                    "INVALID_FASTA", f"Invalid FASTA format or sequence characters on line {number}."
                )
            cleaned.append(residues)
    if not cleaned:
        raise AnalysisError("INVALID_FASTA", "The FASTA file is empty. Begin each sequence with a >name header.")

    records = []
    for record in SeqIO.parse(StringIO("\n".join(cleaned)), "fasta"):
        row = str(record.seq).removesuffix("*")
        residues = row.replace("-", "")
        if not residues or "*" in row or len(row) > MAX_RECORD_LENGTH:
            raise AnalysisError(
                "INVALID_FASTA",
                f"Sequence {record.id} is empty, has an internal stop, or exceeds {MAX_RECORD_LENGTH} characters.",
            )
        detected = molecule
        if molecule == "auto":
            nucleotide_share = sum(ch in "ACGTUN" for ch in residues) / len(residues)
            detected = "dna" if set(residues) <= DNA and nucleotide_share >= 0.9 else "protein"
        if detected == "dna" and set(residues) - DNA:
            raise AnalysisError("INVALID_FASTA", f"Sequence {record.id} contains characters outside the DNA alphabet.")
        parts = record.description.split("|")
        organism = re.search(r"\bOS=(.+?)(?=\s[A-Z]{2}=|$)", record.description)
        bracket_organism = re.search(r"\[([^\]]+)\]", record.description)
        accession = parts[1] if parts[0] in {"sp", "tr"} and len(parts) > 2 else parts[0].split()[0]
        if organism:
            species = organism.group(1)
        elif bracket_organism:
            species = bracket_organism.group(1)
        elif len(parts) > 2 and parts[0] not in {"sp", "tr"}:
            species = parts[1]
        else:
            species = None
        records.append(
            {
                "label": accession,
                "accession": accession,
                "organism": species,
                "description": record.description,
                "molecule": detected,
                "residues": residues,
                "aligned": row,
                **sequence_stats(residues, detected),
            }
        )
        if len(records) > MAX_SEQUENCES:
            raise AnalysisError("INVALID_FASTA", f"Each file can contain up to {MAX_SEQUENCES} sequences.")
    return records


def sequence_stats(residues, molecule):
    composition = dict(sorted(Counter(residues).items()))
    gc = None
    try:
        if molecule == "dna":
            gc = (composition.get("G", 0) + composition.get("C", 0)) / len(residues)
            mass = molecular_weight(residues.replace("U", "T"), seq_type="DNA")
        else:
            mass = molecular_weight(residues, seq_type="protein")
    except ValueError:
        mass = None
    return {"length": len(residues), "composition": composition, "gc": gc, "mass": mass}


def translate_longest_orf(residues):
    sequence = Seq(residues.replace("U", "T"))
    candidates = []
    for strand, oriented in [("+", sequence), ("-", sequence.reverse_complement())]:
        for offset in range(3):
            length = (len(oriented) - offset) // 3 * 3
            if length >= 3:
                translated = str(oriented[offset : offset + length].translate())
                for segment in translated.split("*"):
                    start = segment.find("M")
                    if start >= 0:
                        candidates.append((segment[start:], f"{strand}{offset + 1}"))
    if not candidates:
        raise AnalysisError("INVALID_FASTA", "No ORF with an ATG start codon was found in the six reading frames.")
    return max(candidates, key=lambda item: len(item[0]))
