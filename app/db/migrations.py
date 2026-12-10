import re

from app.core.annotation import build_insights
from app.db.database import decode, encode
from app.services.pipeline import FEATURES, SPECIES


def migrate_english_copy(db):
    if db.execute("PRAGMA user_version").fetchone()[0] >= 1:
        return

    analysis_names = {
        "TP53 · Lima spesies": "TP53 · Five species",
        "TP53 + sekuens unggahan": "TP53 + uploaded sequences",
        "Analisis FASTA unggahan": "Uploaded FASTA analysis",
    }
    for legacy, english in analysis_names.items():
        db.execute("UPDATE analysis SET name=? WHERE name=?", (english, legacy))
        db.execute("UPDATE analysis SET name=? WHERE name=?", (f"{english} (copy)", f"{legacy} (salinan)"))
    db.execute("UPDATE analysis SET name=substr(name, 1, length(name)-9) || '(copy)' WHERE name LIKE '% (salinan)'")

    for row in db.execute("SELECT id, error FROM analysis WHERE error IS NOT NULL"):
        error = decode(row["error"])
        error["message"] = _english_error(error["message"])
        if error.get("hint") == "Tambahkan sekuens atau pakai data contoh.":
            error["hint"] = "Add sequences or use the sample data."
        db.execute("UPDATE analysis SET error=? WHERE id=?", (encode(error), row["id"]))

    preset_labels = {accession: label for accession, label, _ in SPECIES}
    domain_notes = {item["name"]: item["note"] for item in FEATURES["domains"]}
    hotspot_types = {item["pos"]: item["type"] for item in FEATURES["hotspots"]}
    for row in db.execute("SELECT analysis_id, result FROM alignment"):
        result = decode(row["result"])
        sequences = result["sequences"]
        for seq in sequences:
            if seq["source"] == "preset" and seq["accession"] in preset_labels:
                seq["label"] = preset_labels[seq["accession"]]
        for tip in result["tree"]["tips"]:
            tip["label"] = sequences[int(tip["key"][1:]) - 1]["label"]

        annotations = result["annotations"]
        for domain in annotations["domains"]:
            if domain["name"] in domain_notes:
                domain["note"] = domain_notes[domain["name"]]
        for spot in annotations["hotspots"]:
            if spot["pos"] in hotspot_types:
                spot["type"] = hotspot_types[spot["pos"]]
        _, result["insights"] = build_insights(result["columns"], annotations, len(sequences))
        result["warnings"] = [_english_warning(warning) for warning in result["warnings"]]
        db.execute("UPDATE alignment SET result=? WHERE analysis_id=?", (encode(result), row["analysis_id"]))

    for row in db.execute("SELECT analysis_id, payload FROM blast_run"):
        payload = decode(row["payload"])
        for query in payload["queries"]:
            for hit in query["hits"]:
                if hit["organism"] == "Tidak tercantum":
                    hit["organism"] = "Not listed"
        db.execute("UPDATE blast_run SET payload=? WHERE analysis_id=?", (encode(payload), row["analysis_id"]))

    db.execute("PRAGMA user_version = 1")


def _english_warning(warning):
    if warning == "Anotasi TP53 manusia tersedia jika referensi kanonik P04637 ikut dalam alignment.":
        return "Human TP53 annotations are available when the alignment includes the canonical P04637 reference."
    suffix = ": anotasi hotspot dibatasi karena identitas atau cakupan terhadap P04637 di bawah 40%."
    if warning.endswith(suffix):
        return warning.removesuffix(suffix) + (
            ": hotspot annotations are limited because identity or coverage relative to P04637 is below 40%."
        )
    translated = re.fullmatch(r"(.+) diterjemahkan memakai ORF terpanjang \(kerangka (.+), (\d+) aa\)\.", warning)
    if translated:
        name, frame, length = translated.groups()
        return f"{name} was translated using the longest ORF (frame {frame}, {length} aa)."
    return warning


def _english_error(message):
    messages = {
        "Analisis gagal diproses. Coba ulang dengan dataset yang lebih kecil.":
            "Analysis failed. Try again with a smaller dataset.",
        "MSA unggahan harus berisi protein. Untuk DNA, gunakan alignment otomatis dengan penerjemahan ORF.":
            "An uploaded MSA must contain protein sequences. For DNA, use automatic alignment with ORF translation.",
        "Tidak ditemukan ORF dengan kodon mulai ATG di keenam kerangka baca.":
            "No ORF with an ATG start codon was found in the six reading frames.",
        "Dataset terlalu besar untuk alignment otomatis. Unggah MSA yang sudah disejajarkan.":
            "The dataset is too large for automatic alignment. Upload a pre-aligned MSA.",
        "Semua baris MSA harus mempunyai panjang yang sama.": "All MSA rows must have the same length.",
        "Isi hasil alignment berbeda dari sekuens asal.": "The alignment does not match the original sequences.",
        "Alignment melebihi batas 40.000 sel. Kurangi panjang atau jumlah sekuens.":
            "The alignment exceeds the 40,000-cell limit. Reduce sequence length or count.",
    }
    minimum = re.fullmatch(r"Minimal 3 sekuens diperlukan untuk MSA\. Kamu memilih (\d+)\.", message)
    if minimum:
        return f"An MSA requires at least 3 sequences. You selected {minimum[1]}."
    maximum = re.fullmatch(r"Maksimal (\d+) sekuens per analisis\.", message)
    if maximum:
        return f"Each analysis can contain up to {maximum[1]} sequences."
    return messages.get(message, message)
