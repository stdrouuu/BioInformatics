from itertools import combinations, groupby, product
from statistics import mean

from Bio.Phylo.TreeConstruction import DistanceMatrix, DistanceTreeConstructor

from app.core.conservation import are_conservative
from app.core.gaps import column_to_residue, gap_summary
from app.core.msa import substitute_score


def pair_stats(first, second):
    shared = [(left, right) for left, right in zip(first, second) if left != "-" and right != "-"]
    positions = sum(left != "-" or right != "-" for left, right in zip(first, second))
    matches = sum(left == right for left, right in shared)
    return {
        "identity": matches / len(shared) if shared else 0,
        "identity_alignment": matches / positions if positions else 0,
        "similarity": sum(substitute_score(a, b) > 0 for a, b in shared) / len(shared) if shared else 0,
        "matches": matches,
        "overlap": len(shared),
    }


def identity_matrix(rows):
    matrix = [[None for _ in rows] for _ in rows]
    for i, j in product(range(len(rows)), repeat=2):
        matrix[i][j] = matrix[j][i] if j < i else pair_stats(rows[i], rows[j])
    return matrix


def make_tree(matrix, sequences):
    keys = [f"S{i + 1}" for i in range(len(sequences))]
    distances = [[1 - matrix[i][j]["identity_alignment"] for j in range(i)] + [0] for i in range(len(keys))]
    tree = DistanceTreeConstructor().upgma(DistanceMatrix(keys, distances))
    labels = dict(zip(keys, (seq["label"] for seq in sequences)))
    branches = []
    tips = []

    def place(clade, start):
        x = start + (clade.branch_length or 0)
        if clade.is_terminal():
            y = len(tips)
            tips.append({"x": x, "y": y, "label": labels[clade.name], "key": clade.name})
        else:
            children = [place(child, x) for child in clade.clades]
            y = mean(children)
            branches.append([x, min(children), x, max(children)])
        branches.append([start, y, x, y])
        return y

    place(tree.root, 0)
    return {"method": "UPGMA", "newick": tree.format("newick").strip(), "branches": branches, "tips": tips}


def triplet(rows, indices, annotations, global_columns=None):
    source = [rows[i] for i in indices]
    keep = [i for i, letters in enumerate(zip(*source)) if set(letters) != {"-"}]
    subset = ["".join(row[i] for i in keep) for row in source]
    positions = [column_to_residue(row) for row in subset]
    columns = [global_columns[i] for i in keep] if global_columns is not None else [i + 1 for i in keep]
    dbd = next((feature for feature in annotations["domains"] if feature["name"] == "DBD"), None)
    hotspots = {spot["col"] for spot in annotations["hotspots"]}
    categories = []
    differences = []
    pair_counts = dict.fromkeys(combinations(range(3), 2), 0)
    for index, letters in enumerate(zip(*subset)):
        col = columns[index]
        if "-" in letters:
            category = "gap"
        elif len(set(letters)) == 1:
            category = "identical_all"
        elif len(set(letters)) == 2:
            category = "pair_identical"
            pair = next((a, b) for a, b in pair_counts if letters[a] == letters[b])
            pair_counts[pair] += 1
        else:
            category = "all_different"
        categories.append(category)
        if category != "identical_all":
            differences.append(
                {
                    "col": col,
                    "residues": letters,
                    "positions": [row[index] for row in positions],
                    "class": "gap"
                    if category == "gap"
                    else "conserved_class"
                    if are_conservative(letters)
                    else "variable",
                    "dbd": bool(dbd and col and dbd["col_start"] <= col <= dbd["col_end"]),
                    "hotspot": col in hotspots,
                }
            )

    identical_columns = [index for index, category in enumerate(categories) if category == "identical_all"]
    ranges = []
    for _, run in groupby(enumerate(identical_columns), key=lambda item: item[1] - item[0]):
        indices_in_run = [index for _, index in run]
        start, end = indices_in_run[0], indices_in_run[-1]
        ranges.append(
            {
                "start": start + 1,
                "end": end + 1,
                "global_columns": columns[start : end + 1],
                "residues": [[pos[start], pos[end]] for pos in positions],
            }
        )
    pairs = [
        {"indices": [indices[a], indices[b]], "pair_only": count, **pair_stats(subset[a], subset[b])}
        for (a, b), count in pair_counts.items()
    ]
    best = max(pair["identity"] for pair in pairs)
    averages = {index: mean(pair["identity"] for pair in pairs if index in pair["indices"]) for index in indices}
    gaps = [gap_summary(row) for row in subset]
    for row in gaps:
        for gap in row["segments"]:
            gap["global_columns"] = columns[gap["col_start"] - 1 : gap["col_end"]]
    return {
        "indices": indices,
        "length": len(subset[0]),
        "columns": columns,
        "categories": categories,
        "identical_all": len(identical_columns),
        "identical_fraction": len(identical_columns) / len(subset[0]),
        "ranges": ranges,
        "pairs": pairs,
        "closest": [pair for pair in pairs if pair["identity"] == best],
        "outliers": [index for index, value in averages.items() if value == min(averages.values())],
        "gaps": gaps,
        "shared_gaps": [columns[i] for i, letters in enumerate(zip(*subset)) if letters.count("-") >= 2],
        "differences": differences,
    }


def rank_triplets(rows, matrix):
    results = []
    for indices in combinations(range(len(rows)), 3):
        subset = [rows[i] for i in indices]
        considered = identical = 0
        for a, b, c in zip(*subset):
            considered += (a, b, c) != ("-", "-", "-")
            identical += a == b == c and a != "-"
        pair_mean = mean(matrix[a][b]["identity"] for a, b in combinations(indices, 2))
        fraction = identical / considered
        results.append(
            {
                "indices": indices,
                "identical_all": identical,
                "identical_fraction": fraction,
                "pair_mean": pair_mean,
                "score": (fraction + pair_mean) / 2,
            }
        )
    return sorted(results, key=lambda item: -item["score"])
