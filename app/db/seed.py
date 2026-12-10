from app.config import DB_PATH, PRESET, STATIC
from app.core.fasta import read_fasta
from app.db.database import Database, encode, save_sequence
from app.db.migrations import migrate_english_copy
from app.services.pipeline import FEATURES, SPECIES

STRUCTURES = [
    {
        "name": "1TUP",
        "kind": "experimental",
        "label": "1TUP · p53–DNA crystal",
        "filename": "1TUP.pdb",
        "format": "pdb",
        "chain": "B",
        "dna_chains": ["E", "F"],
        "res_start": 94,
        "res_end": 312,
        "citation": "https://www.rcsb.org/structure/1TUP",
    },
    {
        "name": "AF-P04637-F1",
        "kind": "alphafold",
        "label": "AlphaFold · Full-length protein",
        "filename": "AF-P04637-F1.pdb",
        "format": "pdb",
        "chain": "A",
        "dna_chains": [],
        "res_start": 1,
        "res_end": 393,
        "citation": "https://www.rcsb.org/structure/AF_AFP04637F1",
    },
]


def seed(database):
    database.initialize()
    with database.connect() as db:
        for accession, label, color in SPECIES:
            sequence = read_fasta((PRESET / f"{accession}.fasta").read_bytes(), "protein")[0]
            sequence.update(
                source="preset",
                label=label,
                color=color,
                reviewed=sequence["description"].startswith("sp|"),
                url=(
                    f"https://www.ncbi.nlm.nih.gov/protein/{accession}"
                    if accession.startswith(("XP_", "NP_", "YP_", "WP_"))
                    else f"https://www.uniprot.org/uniprotkb/{accession}/entry"
                ),
            )
            save_sequence(db, sequence)
        for domain in FEATURES["domains"]:
            db.execute("INSERT OR REPLACE INTO feature VALUES (?,?)", (domain["name"], encode(domain)))
        for spot in FEATURES["hotspots"]:
            db.execute("INSERT OR REPLACE INTO feature VALUES (?,?)", (f"{spot['ref']}{spot['pos']}", encode(spot)))
        for structure in STRUCTURES:
            if (STATIC / "structures" / structure["filename"]).exists():
                db.execute("INSERT OR REPLACE INTO structure VALUES (?,?)", (structure["name"], encode(structure)))
        migrate_english_copy(db)


if __name__ == "__main__":
    seed(Database(DB_PATH))
    print(f"The TP53 dataset is ready at {DB_PATH}")
