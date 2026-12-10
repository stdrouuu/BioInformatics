from statistics import mean


def map_annotations(rows, positions, stats, reference_index, features, eligible):
    ref_positions = positions[reference_index] if reference_index is not None else [None] * len(stats)
    for stat, pos in zip(stats, ref_positions):
        stat["human_pos"] = pos
    if reference_index is None:
        return {"domains": [], "hotspots": [], "structure_map": {}, "reference_index": None}
    col_of = {pos: index for index, pos in enumerate(ref_positions) if pos is not None}
    domains = []
    structure_map = {pos: dict(stats[index]) for pos, index in col_of.items()}
    for feature in features["domains"]:
        start, end = feature["start"], feature["end"]
        indices = [col_of[pos] for pos in range(start, end + 1) if pos in col_of]
        if indices:
            domains.append(
                {
                    **feature,
                    "col_start": indices[0] + 1,
                    "col_end": indices[-1] + 1,
                    "mean_identity": mean(stats[index]["identity"] for index in indices),
                }
            )
            for index in indices:
                structure_map[ref_positions[index]]["domain"] = feature["name"]

    hotspots = []
    for spot in features["hotspots"]:
        col = col_of.get(spot["pos"])
        if col is None or rows[reference_index][col] != spot["ref"]:
            continue
        structure_map[spot["pos"]]["is_hotspot"] = True
        residues = [
            {"letter": row[col], "pos": pos[col], "annotated": is_eligible}
            for row, pos, is_eligible in zip(rows, positions, eligible)
        ]
        hotspots.append(
            {**spot, "col": col + 1, "residues": residues, "identical": stats[col]["col_class"] == "identical"}
        )
    return {
        "domains": domains,
        "hotspots": hotspots,
        "structure_map": structure_map,
        "reference_index": reference_index,
    }


def build_insights(stats, annotations, count):
    identical = sum(col["col_class"] == "identical" for col in stats)
    summary = {
        "n_seq": count,
        "aln_length": len(stats),
        "fully_identical_columns": identical,
        "mean_identity_dbd": None,
        "mean_identity_other": None,
    }
    statements = [
        f"{identical} of {len(stats)} columns ({identical / len(stats):.1%}) are identical across all {count} sequences."
    ]
    dbd = next((domain for domain in annotations["domains"] if domain["name"] == "DBD"), None)
    if dbd:
        outside = [
            col["identity"] for col in stats if col["human_pos"] and not dbd["start"] <= col["human_pos"] <= dbd["end"]
        ]
        if outside:
            in_dbd, other = dbd["mean_identity"], mean(outside)
            summary.update(mean_identity_dbd=in_dbd, mean_identity_other=other)
            statements.append(
                f"Mean identity is {in_dbd:.1%} in the DBD and {other:.1%} at human reference residues outside the DBD."
            )
            if in_dbd > other:
                statements.append(
                    "Higher conservation in the DBD is consistent with its role in DNA binding and p53 fold stability."
                )
        hotspots = annotations["hotspots"]
        if hotspots:
            shared = sum(spot["identical"] for spot in hotspots)
            statements.append(
                f"{shared} of {len(hotspots)} human cancer hotspot sites have identical residues across all sequences. This reflects the reference residues at the corresponding aligned positions."
            )
    return summary, statements
