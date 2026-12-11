@echo off
setlocal
cd /d "%~dp0"

where py >nul 2>nul
if errorlevel 1 (
  set "PYTHON=python"
) else (
  set "PYTHON=py -3"
)

if not exist ".venv\Scripts\python.exe" (
  echo Creating Python virtual environment...
  %PYTHON% -m venv .venv
  if errorlevel 1 goto :failed
)

echo Installing or updating app dependencies...
".venv\Scripts\python.exe" -m pip install -r requirements.txt
if errorlevel 1 goto :failed

echo.
echo Starting Epson Service Desk...
echo Dashboard: http://127.0.0.1:5000
echo Technician form: http://127.0.0.1:5000/technician
echo Press Ctrl+C to stop the server.
echo.
".venv\Scripts\python.exe" app.py
pause
exit /b 0

:failed
echo.
echo Setup failed. Install Python 3.10 or newer and try again.
pause
exit /b 1
