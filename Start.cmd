@echo off
setlocal
cd /d "%~dp0"
chcp 65001 >nul
set "PYTHONUTF8=1"
set "PYTHONDONTWRITEBYTECODE=1"
set "T03PY="
python -c "import sys; assert sys.version_info>=(3,10)" >nul 2>nul
if not errorlevel 1 set "T03PY=python"
if defined T03PY goto run
py -3 -c "import sys; assert sys.version_info>=(3,10)" >nul 2>nul
if not errorlevel 1 set "T03PY=py -3"
if defined T03PY goto run
echo Please install Python 3.10 or newer and enable PATH. Then reopen Start.cmd.
pause
exit /b 1
:run
%T03PY% server.py --open %*
if errorlevel 1 (
 echo Check that port 8733 is free. If needed run Start.cmd --port 8734.
 pause
)
endlocal
