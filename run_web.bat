@echo off
REM Start the Sprite Studio backend (serves the site + the generate API) and open it.
REM Run from the project root (double-click this file).
cd /d "%~dp0"
if not defined SPRITE_STUDIO_PORT set "SPRITE_STUDIO_PORT=8001"
echo Starting Sprite Studio backend on http://127.0.0.1:%SPRITE_STUDIO_PORT%/  (Ctrl+C to stop)
start "" http://127.0.0.1:%SPRITE_STUDIO_PORT%/website/
python server.py
