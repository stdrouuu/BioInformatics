import base64
import binascii
import csv
import json
from io import BytesIO, StringIO
from threading import Lock
from xml.sax.saxutils import escape

from matplotlib.figure import Figure
from PIL import Image as Picture
from reportlab.lib import colors
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.platypus import Image, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from app.core.errors import AnalysisError

FIGURE_LOCK = Lock()
PURPLE = "#5149c7"


def snapshot(raw):
    if raw is None:
        return None
    try:
        prefix, encoded = raw.split(",", 1)
        if prefix != "data:image/png;base64":
            raise ValueError("wrong image type")
        data = base64.b64decode(encoded, validate=True)
        with Picture.open(BytesIO(data), formats=["PNG"]) as image:
            if image.width * image.height > 4_000_000:
                raise ValueError("image too large")
            image.verify()
        return data
    except (ValueError, OSError, binascii.Error, Picture.DecompressionBombError, SyntaxError) as exc:
        raise AnalysisError("INVALID_SNAPSHOT", "The snapshot must be a PNG of at most 4 megapixels.") from exc


def export(result, blast, file_format):
    if file_format == "json":
        return json.dumps({**result, "blast": blast}, ensure_ascii=False, indent=2), "application/json"
    if file_format == "fasta":
        chunks = []
        for metadata, row in zip(result["sequences"], result["rows"]):
            chunks.append(f">{metadata['id']} {metadata['description']}")
            chunks.extend(row[start : start + 70] for start in range(0, len(row), 70))
        return "\n".join(chunks) + "\n", "text/plain"
    file = StringIO(newline="")
    columns = ["col", "human_pos", "consensus", "identity", "identity_nogap", "gap_fraction", "entropy", "col_class"]
    writer = csv.DictWriter(file, fieldnames=columns)
    writer.writeheader()
    writer.writerows(result["columns"])
    return file.getvalue(), "text/csv"


def _chart(size, draw):
    with FIGURE_LOCK:
        figure = Figure(figsize=size, dpi=125, layout="constrained")
        draw(figure.subplots())
        buffer = BytesIO()
        figure.savefig(buffer, format="png", facecolor="white")
    return Image(buffer, width=440, height=440 * size[1] / size[0])


def generate_pdf(metadata, result, blast, trio, image, sources):
    styles = getSampleStyleSheet()
    styles["Heading2"].textColor = colors.HexColor(PURPLE)
    content = []

    def para(value, style="BodyText"):
        return Paragraph(escape(str(value)).replace("\n", "<br/>"), styles[style])

    def section(title):
        content.append(para(title, "Heading2"))

    def table(headers, rows, widths=None):
        cells = [[para(value) for value in row] for row in [headers, *rows]]
        grid = Table(cells, colWidths=widths, repeatRows=1, hAlign="LEFT")
        grid.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#eae8ff")),
                    ("VALIGN", (0, 0), (-1, -1), "TOP"),
                    ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#f5f6fb")]),
                    ("LINEBELOW", (0, 0), (-1, 0), 0.5, colors.HexColor("#cbc8eb")),
                ]
            )
        )
        content.extend([grid, Spacer(1, 9)])

    def conservation_graph(axis):
        cols = result["columns"]
        x = [item["col"] for item in cols]
        axis.plot(x, [item["identity"] * 100 for item in cols], color=PURPLE, lw=1, label="Identity")
        axis.plot(x, [item["gap_fraction"] * 100 for item in cols], color="#cf7825", lw=1, label="Gap")
        for domain in result["annotations"]["domains"]:
            if domain["name"] == "DBD":
                axis.axvspan(domain["col_start"], domain["col_end"], color=PURPLE, alpha=0.13, label="DBD 102–292")
        spots = result["annotations"]["hotspots"]
        if spots:
            axis.scatter(
                [spot["col"] for spot in spots],
                [cols[spot["col"] - 1]["identity"] * 100 for spot in spots],
                c="#cc365e",
                s=13,
                zorder=4,
                label="Hotspot",
            )
        axis.set(xlabel="Alignment columns", ylabel="Percent", ylim=(-4, 106))
        axis.legend(loc="lower center", ncols=4, fontsize=8)

    sequences = result["sequences"]
    summary = result["summary"]
    content.append(para("Bio53 · Analysis Report", "Title"))
    content.append(para(f"{metadata['name']} · Analysis #{metadata['id']} · {metadata['created_at']}"))
    content.append(
        para(
            f"MSA method: {summary['method']} · Metric: {metadata['params']['conservation_metric']} · {summary['n_seq']} sequences · {summary['aln_length']} columns"
        )
    )
    section("Dataset")
    table(
        ["Name", "Organism", "Accession", "Length", "UniProt status"],
        [
            [
                seq["label"],
                seq["organism"] or "—",
                seq["accession"],
                f"{seq['length']} {'nt' if seq['molecule'] == 'dna' else 'aa'}",
                "Reviewed"
                if seq.get("reviewed") is True
                else "Unreviewed"
                if seq.get("reviewed") is False
                else "Upload",
            ]
            for seq in sequences
        ],
        [90, 116, 85, 66, 83],
    )
    section("BLAST XML")
    if blast:
        query = blast["queries"][0]
        content.append(para(f"{blast['version']} · {blast.get('filename', '')} · Query {query['id']}"))
        hits = query["hits"][:8]
        if hits:
            table(
                ["Accession", "Organism", "Identity", "Coverage", "E-value", "Gap"],
                [
                    [
                        hit["accession"],
                        hit["organism"],
                        f"{hit['identity_pct']:.1%}",
                        f"{hit['query_cover']:.1%}",
                        f"{hit['evalue']:.2g}",
                        hit["gaps"],
                    ]
                    for hit in hits
                ],
                [78, 116, 63, 65, 66, 52],
            )

            def blast_graph(axis):
                axis.barh(
                    [hit["accession"] for hit in reversed(hits)],
                    [hit["identity_pct"] * 100 for hit in reversed(hits)],
                    color=PURPLE,
                )
                axis.set(xlim=(0, 100), xlabel="Top HSP identity (%)")

            content.append(_chart((7.2, 2.2), blast_graph))
        else:
            content.append(para("The first query has no hits."))
    else:
        content.append(para("This analysis has no BLAST XML results."))
    section("Multiple sequence alignment and gaps")
    content.append(para("Preview of the first 35 columns. Export the FASTA file for the full alignment."))

    def alignment_graph(axis):
        axis.set_axis_off()
        axis.set_ylim(len(sequences) - 0.4, -0.8)
        for i, (seq, row) in enumerate(zip(sequences, result["rows"])):
            axis.text(0, i, seq["label"][:22], color=seq.get("color", PURPLE), fontsize=8)
            axis.text(0.25, i, " ".join(row[:35]), family="monospace", fontsize=8)

    content.append(_chart((7.2, max(1, 0.24 * len(sequences) + 0.25)), alignment_graph))
    table(
        ["Sequences", "Gap segments", "Total length", "Gap columns (after residue)"],
        [
            [
                seq["label"],
                gaps["n_gaps"],
                gaps["total_gap_len"],
                ", ".join(
                    f"{gap['col_start']}–{gap['col_end']} ({gap['after_residue']})" for gap in gaps["segments"][:16]
                )
                or "—",
            ]
            for seq, gaps in zip(sequences, result["gaps"])
        ],
        [100, 73, 75, 192],
    )
    section("Residue conservation and hotspots")
    content.append(_chart((7.2, 2.6), conservation_graph))
    domains = result["annotations"]["domains"]
    if domains:
        table(
            ["Domain", "P04637 residues", "MSA column", "Mean identity"],
            [
                [
                    item["name"],
                    f"{item['start']}–{item['end']}",
                    f"{item['col_start']}–{item['col_end']}",
                    f"{item['mean_identity']:.1%}",
                ]
                for item in domains
            ],
            [106, 105, 102, 127],
        )
    hotspots = result["annotations"]["hotspots"]
    if hotspots:
        table(
            ["Hotspot", "Column", "Aligned residues by sequence"],
            [
                [
                    " / ".join(spot["common"]),
                    spot["col"],
                    ", ".join(
                        f"{seq['label']}: {res['letter']}{res['pos'] or ''}"
                        for seq, res in zip(sequences, spot["residues"])
                        if res["annotated"]
                    ),
                ]
                for spot in hotspots
            ],
            [90, 56, 294],
        )
    section("Human p53 structure")
    content.append(para("1TUP (p53–DNA complex, 2.2 Å). AF-P04637-F1 (AlphaFold DB model, CC BY 4.0)."))
    if image:
        with Picture.open(BytesIO(image)) as picture:
            width, height = picture.size
        scale = min(440 / width, 265 / height)
        content.append(Image(BytesIO(image), width=width * scale, height=height * scale))
    section("Three-sequence comparison")
    content.append(
        para(
            f"{' · '.join(sequences[i]['label'] for i in trio['indices'])}: {trio['identical_all']} of {trio['length']} identical columns ({trio['identical_fraction']:.1%})."
        )
    )
    table(
        ["Pair", "Identity (excluding gaps)", "BLOSUM62 similarity"],
        [
            [
                " – ".join(sequences[i]["label"] for i in pair["indices"]),
                f"{pair['identity']:.1%}",
                f"{pair['similarity']:.1%}",
            ]
            for pair in trio["pairs"]
        ],
        [185, 125, 130],
    )
    table(
        ["Top combinations", "All three identical", "Pairwise identity"],
        [
            [
                " – ".join(sequences[i]["label"] for i in rank["indices"]),
                f"{rank['identical_fraction']:.1%}",
                f"{rank['pair_mean']:.1%}",
            ]
            for rank in result["ranking"][:5]
        ],
        [185, 125, 130],
    )
    section("Findings")
    content.extend(para(line) for line in [*result["insights"], *result["warnings"]])
    section("References")
    content.extend(para(f"{source['label']} · {source['url']}") for source in sources)
    out = BytesIO()
    SimpleDocTemplate(out, title="TP53 Analysis Report", author="Bio53").build(content)
    return out.getvalue()
