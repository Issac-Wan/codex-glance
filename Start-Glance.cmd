@echo off
setlocal
title Codex Glance
echo.
echo   Codex Glance   /   Windows
echo.
echo   Starts Codex with a temporary local DevTools port.
echo   Other local processes may control this session. Use a trusted PC.
echo   Quit Codex completely before starting. No startup task is added.
echo.
echo     1   Glow     - rings
echo     2   Line     - progress bars
echo     P   Preview  - sample data only
echo     Q   Quit
echo.
choice /C 12PQ /N /M "  Select [1 / 2 / P / Q]  "
if errorlevel 4 exit /b 0
if errorlevel 3 (
  start "" "%~dp0docs\preview.html"
  exit /b 0
)
if not errorlevel 1 exit /b 0
if errorlevel 2 (set "LOOK=line") else (set "LOOK=glow")
set "GLANCE_NODE=node.exe"
if exist "%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe" set "GLANCE_NODE=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
if exist "%ProgramFiles%\nodejs\node.exe" set "GLANCE_NODE=%ProgramFiles%\nodejs\node.exe"
"%GLANCE_NODE%" "%~dp0scripts\start.mjs" --launch %LOOK%
if errorlevel 1 (
  echo.
  echo   See README.md for setup and troubleshooting.
  pause
  exit /b 1
)
endlocal
