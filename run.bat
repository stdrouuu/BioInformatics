@echo off
cd /d "%~dp0"

if not exist ".venv\Scripts\python.exe" (
    echo Membuat virtual environment...
    python -m venv .venv
    if errorlevel 1 (
        echo Gagal membuat virtual environment. Pastikan Python sudah terpasang.
        pause
        exit /b 1
    )
    echo Menginstall dependensi...
    .\.venv\Scripts\python.exe -m pip install -r requirements.txt
    if errorlevel 1 (
        echo Gagal menginstall dependensi.
        pause
        exit /b 1
    )
)

echo Menjalankan Bio53 di http://127.0.0.1:8014/ ...
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8014
pause
