@echo off
setlocal
set "AIDE_CLI=%~dp0scripts\aide.py"
if exist "%~dp0.venv-core\Scripts\python.exe" (
  "%~dp0.venv-core\Scripts\python.exe" "%AIDE_CLI%" %*
  goto finish
)
where py.exe >nul 2>nul
if not errorlevel 1 (
  py.exe -3.11 "%AIDE_CLI%" %*
  goto finish
)
where uv.exe >nul 2>nul
if not errorlevel 1 (
  uv.exe run --no-project --python 3.11 "%AIDE_CLI%" %*
  goto finish
)
where python.exe >nul 2>nul
if not errorlevel 1 (
  python.exe "%AIDE_CLI%" %*
  goto finish
)
echo Install Python 3.11 or uv first.
exit /b 1
:finish
exit /b %ERRORLEVEL%
