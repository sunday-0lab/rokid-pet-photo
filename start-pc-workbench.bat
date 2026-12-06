@echo off
setlocal
title Rokid Pet Atelier - PC Workbench (Port 8788)
cd /d "%~dp0"

echo ============================================================
echo   PET ATELIER - Rokid Pet Photo PC Workbench (Port 8788)
echo ============================================================
echo.

if not exist "companion-web\server.js" (
    echo [ERROR] companion-web\server.js not found!
    echo Please UNZIP the downloaded archive first, then double-click
    echo start-pc-workbench.bat inside the extracted folder.
    echo.
    pause
    exit /b 1
)

set "NODE_BIN="
where node >nul 2>nul
if %errorlevel%==0 (
    set "NODE_BIN=node"
) else if exist "%ProgramFiles%\nodejs\node.exe" (
    set "NODE_BIN=%ProgramFiles%\nodejs\node.exe"
) else if exist "%LocalAppData%\Programs\nodejs\node.exe" (
    set "NODE_BIN=%LocalAppData%\Programs\nodejs\node.exe"
)

if "%NODE_BIN%"=="" (
    echo [ERROR] Node.js is not installed on this Windows PC.
    echo Please install Node.js LTS from: https://nodejs.org/
    echo After installing Node.js, double-click this file again.
    echo.
    pause
    exit /b 1
)

echo [OK] Node.js found: %NODE_BIN%
echo [OK] Opening browser at: http://localhost:8788
echo [TIP] Keep this black window open while using the web page or glasses.
echo       Press Ctrl+C to stop the server.
echo.

start "" cmd /c "timeout /t 2 /nobreak >nul & start "" http://localhost:8788"
"%NODE_BIN%" "companion-web\server.js"

echo.
echo [INFO] Server stopped (if port 8788 is already in use, open http://localhost:8788 directly).
pause
