@echo off
title Stop Ship Desk
rem Turns off Ship Desk running in the background (the same as "Turn off" at the top of the page).
rem With Python it asks first whether the running Ship Desk is the one from this folder (another copy is left on).
cd /d "%~dp0"
set "PY="
python --version >nul 2>nul && set "PY=python"
if not defined PY py -3 --version >nul 2>nul && set "PY=py -3"
if defined PY (
  echo.
  %PY% serve.py --stop
  goto done
)
curl -s -f -X POST -H "X-Ship-Desk: 1" -H "Origin: http://127.0.0.1:5091" http://127.0.0.1:5091/api/shutdown >nul 2>nul
if errorlevel 1 (
  echo.
  echo   Ship Desk wasn't running.
) else (
  echo.
  echo   Ship Desk is turning off.
)
:done
rem (a 3 second pause that also works when the window's input is redirected)
ping -n 4 127.0.0.1 >nul
