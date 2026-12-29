@echo off
cd /d "%~dp0"
echo Starting NOC Pulse Network Monitoring Server...
echo Dashboard URL: http://127.0.0.1:8080
start "" http://127.0.0.1:8080
".venv\Scripts\uvicorn.exe" app.main:app --host 0.0.0.0 --port 8080
pause
