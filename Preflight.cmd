@echo off
setlocal
cd /d "%~dp0"
chcp 65001 >nul
set "PYTHONUTF8=1"
set "PYTHONDONTWRITEBYTECODE=1"
python -c "import sys; assert sys.version_info>=(3,10)" >nul 2>nul
if errorlevel 1 (
 py -3 preflight.py
) else (
 python preflight.py
)
pause
endlocal
