@echo off
setlocal
title Codex Glance
pushd "%~dp0" || exit /b 1
call windows\Build.cmd
if errorlevel 1 (
  echo Could not build Codex Glance. Extract the full ZIP and check .NET Framework 4.8.
  popd
  pause
  exit /b 1
)
start "" "%CD%\dist\CodexGlance-Setup.exe"
popd
