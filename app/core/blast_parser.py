import math
import re
from xml.etree.ElementTree import ParseError

from defusedxml.common import DefusedXmlException
from defusedxml.ElementTree import fromstring

from app.core.errors import AnalysisError


def _span(element, prefix):
    return [int(element.findtext(f"Hsp_{prefix}-{edge}", "0")) for edge in ("from", "to")]


def parse_blast_xml(raw, organisms=None):
    organisms = organisms or {}
    try:
        root = fromstring(raw, forbid_external=True, forbid_entities=True)
        if root.tag != "BlastOutput" or not root.findall("./BlastOutput_iterations/Iteration"):
            raise ValueError("not classic BlastXML")
        program = root.findtext("BlastOutput_program", "BLAST")
        queries = []
        for iteration in root.findall("./BlastOutput_iterations/Iteration"):
            query = {
                field: iteration.findtext(f"Iteration_query-{field}") or root.findtext(f"BlastOutput_query-{field}", "")
                for field in ("id", "def", "len")
            }
            query["len"] = int(query["len"])
            if query["len"] < 1:
                raise ValueError("invalid query length")
            query["hits"] = []
            for hit in iteration.findall("./Iteration_hits/Hit"):
                definition = hit.findtext("Hit_def", "")
                accession = hit.findtext("Hit_accession") or hit.findtext("Hit_id", "")
                organism = re.search(r"\[([^\[\]]+)\]\s*$", definition)
                os_tag = re.search(r"\bOS=(.+?)(?=\s[A-Z]{2}=|$)", definition)
                hsps = []
                for hsp in hit.findall("./Hit_hsps/Hsp"):
                    qseq, hseq, midline = (hsp.findtext(f"Hsp_{field}", "") for field in ("qseq", "hseq", "midline"))
                    size = int(hsp.findtext("Hsp_align-len", "0"))
                    count = int(hsp.findtext("Hsp_identity", "0"))
                    if size < 1 or len(qseq) != size or len(hseq) != size or not 0 <= count <= size:
                        raise ValueError("invalid HSP")
                    q_from, q_to = _span(hsp, "query")
                    h_from, h_to = _span(hsp, "hit")
                    score = float(hsp.findtext("Hsp_bit-score", "0"))
                    evalue = float(hsp.findtext("Hsp_evalue", "0"))
                    if not (
                        math.isfinite(score)
                        and math.isfinite(evalue)
                        and score >= 0
                        and evalue >= 0
                        and 1 <= min(q_from, q_to) <= max(q_from, q_to) <= query["len"]
                        and min(h_from, h_to) >= 1
                    ):
                        raise ValueError("invalid HSP coordinates or score")
                    hsps.append(
                        {
                            "bit_score": score,
                            "evalue": evalue,
                            "identities": count,
                            "positives": int(hsp.findtext("Hsp_positive", str(count))),
                            "gaps": int(hsp.findtext("Hsp_gaps", str(sum("-" in pair for pair in zip(qseq, hseq))))),
                            "align_len": size,
                            "identity_pct": count / size,
                            "query_cover": (abs(q_to - q_from) + 1) / query["len"],
                            "query_from": q_from,
                            "query_to": q_to,
                            "hit_from": h_from,
                            "hit_to": h_to,
                            "qseq": qseq,
                            "midline": midline,
                            "hseq": hseq,
                            "query_gap_columns": [i for i, ch in enumerate(qseq, 1) if ch == "-"],
                            "hit_gap_columns": [i for i, ch in enumerate(hseq, 1) if ch == "-"],
                        }
                    )
                if not hsps:
                    raise ValueError("missing HSP")
                hsps.sort(key=lambda item: (item["evalue"], -item["bit_score"]))
                species = (
                    organism.group(1)
                    if organism
                    else os_tag.group(1)
                    if os_tag
                    else organisms.get(accession, "Tidak tercantum")
                )
                query["hits"].append(
                    {
                        "accession": accession,
                        "definition": definition,
                        "organism": species,
                        "length": int(hit.findtext("Hit_len", "0")),
                        "hsps": hsps,
                        **hsps[0],
                    }
                )
            query["hits"].sort(key=lambda item: (item["evalue"], -item["bit_score"]))
            queries.append(query)
        return {
            "program": program,
            "db": root.findtext("BlastOutput_db", ""),
            "version": root.findtext("BlastOutput_version", ""),
            "queries": queries,
        }
    except (ParseError, DefusedXmlException, ValueError, OverflowError) as exc:
        raise AnalysisError(
            "INVALID_BLAST_XML",
            "File tidak terbaca sebagai BLAST XML klasik. Ekspor kembali hasil BLAST menggunakan format XML.",
        ) from exc
