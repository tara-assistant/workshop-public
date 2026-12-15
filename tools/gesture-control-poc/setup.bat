@echo off
setlocal
cd /d "%~dp0"
where python >nul 2>nul
if errorlevel 1 (
  echo Python 3.12 x64 is required. Install it from https://www.python.org/downloads/windows/ and reopen this window.
  exit /b 1
)
python -c "import sys; assert sys.version_info[:2] == (3, 12), 'Use Python 3.12'"
if errorlevel 1 (
  echo Python 3.12 x64 is required; install it from https://www.python.org/downloads/windows/.
  exit /b 1
)
if not exist ".venv\Scripts\python.exe" (
  python -m venv .venv
  if errorlevel 1 (
    echo Could not create the project-local virtual environment.
    exit /b 1
  )
)
".venv\Scripts\python.exe" -c "import sys, struct; assert sys.version_info[:2] == (3, 12) and struct.calcsize('P') == 8, 'Use 64-bit Python 3.12'"
if errorlevel 1 (
  echo Existing local environment is not 64-bit Python 3.12. Recreate .venv with Python 3.12 x64.
  exit /b 1
)
".venv\Scripts\python.exe" -m ensurepip --upgrade
if errorlevel 1 (
  echo Could not initialize pip in the project-local environment.
  exit /b 1
)
".venv\Scripts\python.exe" -m pip install -r requirements.txt
if errorlevel 1 (
  echo Dependency installation failed.
  exit /b 1
)
".venv\Scripts\python.exe" download_model.py
if errorlevel 1 (
  echo Hand-tracking model download failed.
  exit /b 1
)
echo Setup complete. Start with start_dry_run.bat. Read README.md before using start_poc.bat --live.
endlocal
