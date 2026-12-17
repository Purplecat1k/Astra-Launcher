@echo off
cd /d "%~dp0"
".python\python.exe" "backend\app.py"
if errorlevel 1 pause
