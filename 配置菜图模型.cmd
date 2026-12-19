@echo off
setlocal
cd /d "%~dp0"
where python >nul 2>nul
if errorlevel 1 (py -3 -X utf8 channels.py --images) else (python -X utf8 channels.py --images)
if errorlevel 1 pause
endlocal
