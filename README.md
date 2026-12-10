# Bio53

Aplikasi bioinformatika satu halaman untuk membandingkan protein p53 dari manusia, simpanse, mencit, tikus, dan sapi. Python menghitung alignment, identitas, gap, konservasi, anotasi, dan perbandingan triplet. SQLite menyimpan data dan hasil per workspace browser.

<img width="1901" height="984" alt="Screenshot 2026-12-10 174742" src="https://github.com/user-attachments/assets/77b71513-b721-49a3-8eca-8765ea3a7ea8" />


## Panduan menjalankan dari ZIP di Windows

### 1. Siapkan proyek

1. Ekstrak ZIP GitHub dengan **Extract All**.
2. Buka folder hasil ekstrak yang berisi `run.bat`, `requirements.txt`, serta folder `app` dan `data`.
3. Siapkan Python 3.11 atau lebih baru yang bisa dipanggil dengan perintah `python`, dan browser yang mendukung WebGL untuk penampil struktur 3D. Koneksi internet diperlukan saat instalasi dependensi pertama.

### 2. Jalankan server

Klik dua kali `run.bat`. Pada peluncuran pertama, skrip membuat virtual environment `.venv` dan memasang dependensi. Biarkan jendela server terbuka selama menggunakan Bio53.

Jika peluncuran lewat `run.bat` gagal, buka PowerShell di folder proyek dan jalankan perintah berikut satu per satu. Jika `.venv` sudah ada, mulai dari perintah kedua.

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8014
```

### 3. Buka dan coba demo

1. Setelah server berjalan, buka [Bio53](http://127.0.0.1:8014/) di browser. Server menyiapkan database SQLite dan data contoh secara otomatis.
2. Klik **Try TP53 Demo Study**, lalu klik **Run analysis** di halaman **Data**.
3. Setelah analisis selesai, hasil demo menampilkan lima sekuens protein p53 dengan alignment sepanjang 404 kolom.

Setelah dependensi terpasang, analisis demo dan kedua struktur 3D dapat digunakan secara offline. Beberapa ikon yang dimuat dari CDN mungkin tidak muncul. Antarmuka API tersedia di [Swagger](http://127.0.0.1:8014/docs).

Untuk menghentikan server, tekan **Ctrl+C** di terminal atau tutup jendela `run.bat`.

### Jika ada kendala

- Jika `python` tidak dikenali, pastikan Python sudah terpasang dan tersedia di PATH, lalu buka ulang terminal.
- Jika instalasi dependensi terputus, pastikan internet tersambung dan ulangi perintah `pip install` dari langkah 2 sebelum menyalakan server.
- Jika port 8014 sudah dipakai, tutup server Bio53 yang masih aktif atau jalankan perintah Uvicorn di langkah 2 dengan `--port 8015`. Untuk port 8015, buka `http://127.0.0.1:8015/` dan gunakan `http://127.0.0.1:8015/docs` untuk Swagger.

## Alur penggunaan

1. Jalankan contoh, atau unggah FASTA dan gabungkan dengan lima referensi. Untuk MSA dari unggahan saja, pilih **Hanya sekuens unggahan** dan siapkan minimal tiga sekuens. **Unggah MSA** menerima aligned FASTA protein dengan panjang baris yang sama.
2. Unggah BLAST XML klasik dari BLAST+ atau NCBI. Contoh memuat hasil `blastp` sungguhan dari kelima protein preset. Pada tabel, identitas dan cakupan berasal dari HSP teratas setiap hit.
3. Klik kolom MSA, hotspot, atau residu 3D untuk menyinkronkan pilihan. Gunakan minimap grafik untuk menyorot rentang, atau pilih koordinat spesies pada panel MSA.
4. Pilih tiga sekuens di Triplet Explorer. Buka rentang identik, posisi berbeda, gap, atau peringkat kombinasi. Opsi sejajarkan ulang membangun MSA terpisah untuk ketiganya.
5. Gunakan **Riwayat** untuk membuka kembali, menduplikasi, atau menghapus hasil.

## Data dan metode

| Spesies | Referensi UniProtKB | Panjang |
|---|---|---:|
| Manusia | [P04637](https://www.uniprot.org/uniprotkb/P04637/entry) | 393 aa |
| Simpanse | [K7B1Z3](https://www.uniprot.org/uniprotkb/K7B1Z3/entry), unreviewed | 393 aa |
| Mencit | [P02340](https://www.uniprot.org/uniprotkb/P02340/entry) | 390 aa |
| Tikus | [P10361](https://www.uniprot.org/uniprotkb/P10361/entry) | 391 aa |
| Sapi | [P67939](https://www.uniprot.org/uniprotkb/P67939/entry) | 386 aa |

- FASTA UniProtKB diambil 8 Desember 2026. Aksesi `Q5IS68` pada dokumen mengacu pada GAD1 simpanse. Preset memakai sekuens penuh TP53 `K7B1Z3`.
- Alignment preset dibuat memakai FAMSA melalui pyFAMSA 0.7.0 (404 kolom). Alignment baru memakai MAFFT bila tersedia, dengan center-star Biopython dan BLOSUM62 sebagai fallback. Deteksi molekul otomatis dapat diganti lewat pilihan tipe sekuens. DNA diterjemahkan dari ORF terpanjang yang dimulai dengan ATG dalam enam kerangka baca menggunakan kode genetik standar.
- Grafik standar membagi frekuensi residu konsensus dengan jumlah semua baris. Pilihan tanpa gap membagi dengan jumlah residu teramati. Entropi Shannon dinormalisasi dengan log₂(20). Matriks menunjukkan identitas pada kolom tempat kedua sekuens memiliki residu. Tooltip juga menampilkan pembagi yang mencakup gap yang hanya ada di salah satu baris, serta kemiripan BLOSUM62.
- DBD mengikuti fitur `DNA binding` UniProt P04637 (102–292). TAD, Proline-rich, dan wilayah regulasi C-terminal memakai batas perkiraan yang ditandai pada anotasi. Posisi hotspot manusia menggunakan [NCI TP53 Database](https://tp53.cancer.gov/) dan [publikasi tentang hotspot TP53](https://pmc.ncbi.nlm.nih.gov/articles/PMC5729536/). Posisi homolog ditampilkan jika identitas dan cakupan unggahan terhadap P04637 mencapai 40%.
- [RCSB PDB 1TUP](https://www.rcsb.org/structure/1TUP) menampilkan rantai p53 B dan DNA kompleks kristal. Model seluruh protein [AF-P04637-F1 v6](https://www.rcsb.org/structure/AF_AFP04637F1) dari AlphaFold DB berlisensi CC BY 4.0. Koordinat model dikonversi dari BinaryCIF RCSB ke PDB dengan pLDDT pada kolom B-factor. Kontrol pLDDT tersedia pada model AlphaFold.
- BLAST contoh dibuat dengan BLAST+ 2.17.0 (`blastp -outfmt 5`), dengan P04637 sebagai query dan lima FASTA UniProtKB sebagai database protein lokal. E-value mencerminkan database contoh kecil tersebut.

`app/core` berisi parser, metode bioinformatika, dan generator laporan. `app/services` menggabungkan pipeline. `app/api` menyediakan REST untuk UI. `app/db` menyiapkan SQLite dan data awal. `app/static` memuat dashboard serta distribusi lokal Plotly, 3Dmol.js, dan Inter beserta lisensinya.

Database standar berada di `data/app.db`. Atur `TP53_DB_PATH` untuk lokasi lain. Browser menyimpan UUID workspace di `localStorage`. Jalankan pada loopback untuk penggunaan lokal per perangkat. Batas unggahan 5 MiB, 3–20 sekuens per alignment, maksimal 6.000 karakter per sekuens dan 40.000 sel per alignment.

## Uji

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
.\.venv\Scripts\python.exe -m pytest --cov=app/core --cov-report=term-missing
.\.venv\Scripts\python.exe -m ruff check app tests
```
