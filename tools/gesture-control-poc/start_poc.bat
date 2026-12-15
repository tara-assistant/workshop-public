@echo off
setlocal
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  echo Missing local environment. Run setup.bat first.
  exit /b 1
)
".venv\Scripts\python.exe" -m gesture_control.app %*
endlocal
