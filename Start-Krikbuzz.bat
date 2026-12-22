@echo off
setlocal
cd /d "%~dp0"
if exist ".venv\Scripts\python.exe" goto install
where py >nul 2>nul
if errorlevel 1 (
  python -m venv .venv
) else (
  py -3 -m venv .venv
)
if errorlevel 1 goto failed
:install
".venv\Scripts\python.exe" -m pip install -r requirements.txt
if errorlevel 1 goto failed
set PORT=8000
echo Open http://localhost:8000 and keep this window open. Press Ctrl+C to stop.
start "" /b ".venv\Scripts\python.exe" -c "import time,webbrowser; time.sleep(2); webbrowser.open('http://localhost:8000')"
".venv\Scripts\python.exe" server.py
if errorlevel 1 goto failed
exit /b 0
:failed
echo Check that Python 3.12 is installed, the internet is available for setup and port 8000 is free.
pause
exit /b 1
