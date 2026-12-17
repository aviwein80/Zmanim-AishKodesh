@echo off
setlocal EnableExtensions
set "SCRIPT_DIR=%~dp0"
if "%SCRIPT_DIR:~-1%"=="\" set "SCRIPT_DIR=%SCRIPT_DIR:~0,-1%"
set "PS_SCRIPT=%SCRIPT_DIR%\scripts\ZmanimTabletSetup.ps1"

if not exist "%PS_SCRIPT%" (
    echo ERROR: Could not find "%PS_SCRIPT%".
    echo Please unzip the whole tablet-setup.zip file first (right-click -^> Extract All),
    echo then double-click "Start Tablet Setup.bat" inside the unzipped folder.
    echo.
    pause
    exit /b 1
)

net session >nul 2>&1
if %errorlevel% neq 0 (
    echo Requesting Administrator permission...
    echo Please click "Yes" on the Windows permission popup.
    powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$q = [char]34; Start-Process -FilePath 'powershell.exe' -Verb RunAs -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ($q + $env:PS_SCRIPT + $q))"
    exit /b %errorlevel%
)

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%PS_SCRIPT%" %*
exit /b %errorlevel%
