@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
title Lokarin Accounting

rem Lokarin accounting system - double-click to start. Keep this window open while working.
rem Messages are in English because the Windows console shows Arabic text reversed.

set "PY="
where py >nul 2>nul && set "PY=py -3"
if not defined PY where python >nul 2>nul && set "PY=python"
if not defined PY (
  echo.
  echo  Python is not installed on this computer.
  echo  Install Python 3.13 from https://www.python.org/downloads/windows/
  echo  and tick "Add python.exe to PATH" on the first screen. Then run this file again.
  start "" https://www.python.org/downloads/windows/
  pause
  exit /b 1
)

if not exist ".venv\Scripts\python.exe" (
  echo  First-time setup, this takes a minute or two...
  %PY% -m venv .venv || goto :fail
)
".venv\Scripts\python.exe" -m pip install --disable-pip-version-check -q -r requirements.txt || goto :fail

set DJANGO_DEBUG=1
".venv\Scripts\python.exe" manage.py setup_local || goto :fail

echo.
echo  ================================================
echo   Lokarin is running at:  http://127.0.0.1:8000
echo   Keep this window open. Close it to stop.
echo  ================================================
echo.
start "" http://127.0.0.1:8000
".venv\Scripts\python.exe" manage.py runserver 127.0.0.1:8000 --noreload
goto :eof

:fail
echo.
echo  Something went wrong. Please send a screenshot of this window.
pause
exit /b 1
