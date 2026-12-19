@echo off
cd /d "%~dp0"
where python >nul 2>nul
if errorlevel 1 (py -3 -X utf8 channels.py) else (python -X utf8 channels.py)
if errorlevel 1 pause
