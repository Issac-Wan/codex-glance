@echo off
setlocal
pushd "%~dp0.." || exit /b 1
set "FX=%SystemRoot%\Microsoft.NET\Framework64\v4.0.30319"
"%FX%\csc.exe" "/lib:%FX%\WPF" /target:winexe /out:dist\CodexGlance-Setup.exe @windows\Glance.rsp
set "RESULT=%ERRORLEVEL%"
popd
exit /b %RESULT%
