@echo off
REM Start the Sprite Studio backend (serves the site + the generate API) and open it.
REM Run from the project root (double-click this file).
cd /d "%~dp0"
echo Starting Sprite Studio backend on http://127.0.0.1:8000/  (Ctrl+C to stop)
start "" http://127.0.0.1:8000/website/
python server.py
