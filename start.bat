@echo off
setlocal
set "AIDE_CLI=%~dp0scripts\aide.py"
if exist "%~dp0.venv-core\Scripts\python.exe" (
  "%~dp0.venv-core\Scripts\python.exe" "%AIDE_CLI%" %*
  goto finish
)
rem Probe the executable itself. where.exe can miss Windows app shims.
py.exe -3.11 -V >nul 2>&1
if not errorlevel 1 (
  py.exe -3.11 "%AIDE_CLI%" %*
  goto finish
)
uv.exe --version >nul 2>&1
if not errorlevel 1 (
  uv.exe run --no-project --python 3.11 "%AIDE_CLI%" %*
  goto finish
)
python.exe -V >nul 2>&1
if not errorlevel 1 (
  python.exe "%AIDE_CLI%" %*
  goto finish
)
echo Install Python 3.11 or uv first.
exit /b 1
:finish
exit /b %ERRORLEVEL%
