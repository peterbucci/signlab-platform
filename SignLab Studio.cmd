@echo off
setlocal
cd /d "%~dp0"
where pythonw.exe >nul 2>&1 || (
  echo Studio needs Python 3.11 or newer for this source build. Install Python and reopen Studio.
  pause
  exit /b 1
)
start "" pythonw.exe -I "%~dp0tools\desktop.py"
