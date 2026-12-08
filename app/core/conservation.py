from collections import Counter
from itertools import combinations
from math import log2

from app.core.msa import substitute_score

AA_CLASSES = {aa: index for index, group in enumerate(("AVLIMC", "FWY", "STNQ", "KRH", "DE", "G", "P")) for aa in group}


def are_conservative(residues):
    residues = set(residues) - {"-"}
    groups = {AA_CLASSES.get(residue, residue) for residue in residues}
    return len(groups) == 1 or all(substitute_score(a, b) >= 0 for a, b in combinations(residues, 2))


def column_stats(rows):
    stats = []
    for column, letters in enumerate(zip(*rows), 1):
        counts = Counter(ch for ch in letters if ch != "-")
        size = sum(counts.values())
        gap_fraction = 1 - size / len(rows)
        consensus, frequency = counts.most_common(1)[0] if counts else ("-", 0)
        entropy = -sum((n / size) * log2(n / size) for n in counts.values()) / log2(20)
        if gap_fraction >= 0.5:
            col_class = "gap_dominant"
        elif len(counts) == 1:
            col_class = "identical_except_gap" if gap_fraction else "identical"
        else:
            col_class = "conserved_class" if are_conservative(counts) else "variable"
        stats.append(
            {
                "col": column,
                "consensus": consensus,
                "identity": frequency / len(rows),
                "identity_nogap": frequency / size if size else 0,
                "gap_fraction": gap_fraction,
                "entropy": max(0.0, entropy),
                "col_class": col_class,
            }
        )
    return stats


def smooth(values, window):
    if window == 1:
        return values
    prefix = [0]
    for value in values:
        prefix.append(prefix[-1] + value)
    radius = window // 2
    output = []
    for index in range(len(values)):
        start, end = max(0, index - radius), min(len(values), index + radius + 1)
        output.append((prefix[end] - prefix[start]) / (end - start))
    return output
