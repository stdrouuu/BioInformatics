from itertools import groupby


def column_to_residue(row):
    positions = []
    residue = 0
    for letter in row:
        residue += letter != "-"
        positions.append(residue if letter != "-" else None)
    return positions


def gap_segments(row):
    column = 1
    residue = 0
    segments = []
    for is_gap, group in groupby(row, key=lambda ch: ch == "-"):
        length = sum(1 for _ in group)
        end = column + length - 1
        if is_gap:
            kind = "N-terminal" if column == 1 else "C-terminal" if end == len(row) else "internal"
            segments.append(
                {"col_start": column, "col_end": end, "length": length, "after_residue": residue, "kind": kind}
            )
        else:
            residue += length
        column = end + 1
    return segments


def gap_summary(row):
    segments = gap_segments(row)
    return {"n_gaps": len(segments), "total_gap_len": row.count("-"), "segments": segments}
