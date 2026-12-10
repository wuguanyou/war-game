@echo off
setlocal
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  echo Create a Windows Python virtual environment and install requirements-python.txt first.
  pause
  exit /b 1
)
echo Open http://127.0.0.1:8080 in your browser. Press Ctrl+C to stop.
".venv\Scripts\python.exe" -m python_backend %*
if errorlevel 1 pause
