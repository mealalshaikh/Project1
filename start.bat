@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
title Lokarin Accounting

rem ===== تشغيل نظام لوكارين المحاسبي على هذا الجهاز =====
rem اضغط على هذا الملف مرتين. اترك النافذة السوداء مفتوحة طوال استخدام النظام.

set "PY="
where py >nul 2>nul && set "PY=py -3"
if not defined PY where python >nul 2>nul && set "PY=python"
if not defined PY (
  echo.
  echo  Python غير مثبت على هذا الجهاز.
  echo  Python is not installed. Install it from https://www.python.org/downloads/
  echo  وعند التثبيت فعّل خيار: Add python.exe to PATH
  echo  ثم شغّل هذا الملف مرة أخرى.
  start "" https://www.python.org/downloads/
  pause
  exit /b 1
)

if not exist ".venv\Scripts\python.exe" (
  echo  التجهيز لأول مرة، قد يستغرق دقيقة أو دقيقتين...
  %PY% -m venv .venv || goto :fail
)
".venv\Scripts\python.exe" -m pip install --disable-pip-version-check -q -r requirements.txt || goto :fail

set DJANGO_DEBUG=1
".venv\Scripts\python.exe" manage.py setup_local || goto :fail

echo.
echo  النظام يعمل الآن على: http://127.0.0.1:8000
echo  System is running at:  http://127.0.0.1:8000
echo  لإيقاف النظام أغلق هذه النافذة.
echo.
start "" http://127.0.0.1:8000
".venv\Scripts\python.exe" manage.py runserver 127.0.0.1:8000 --noreload
goto :eof

:fail
echo.
echo  حدث خطأ أثناء التشغيل. صوّر هذه النافذة وأرسلها.
echo  Something went wrong. Please send a screenshot of this window.
pause
exit /b 1
