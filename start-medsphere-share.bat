@echo off
setlocal EnableDelayedExpansion

title MedSphere AI - Remote Share via Cloudflare Tunnel
color 0B

echo ============================================
echo   MedSphere AI - Quick Remote Share
echo ============================================
echo.

:: Detect package manager (prefer pnpm for MedSphere AI, fall back to npm)
set "PKG_MGR="
where npm >nul 2>nul
if %ERRORLEVEL% equ 0 set "PKG_MGR=npm"
where pnpm >nul 2>nul
if %ERRORLEVEL% equ 0 set "PKG_MGR=pnpm"

if "%PKG_MGR%"=="" (
    echo [ERROR] Neither pnpm nor npm is installed or in PATH.
    pause
    exit /b 1
)

:: Check if cloudflared is available
where cloudflared >nul 2>nul
if %ERRORLEVEL% neq 0 (
    echo [ERROR] cloudflared is not installed or not in PATH.
    echo Install it from: https://developers.cloudflare.com/cloudflare-one/connections/connect-apps/install-and-setup/installation/
    pause
    exit /b 1
)

echo [1/2] Starting MedSphere AI dev server using %PKG_MGR%...
echo.

:: Start dev server in a new window (/D with trailing dot safely handles spaces in path)
start "MedSphere AI Dev Server" /D "%~dp0." cmd /c "%PKG_MGR% run dev"

:: Wait for dev server to start (vite.config.ts serves on port 5173 with allowedHosts: true)
echo Waiting for dev server to start on http://localhost:5173 ...
timeout /t 5 /nobreak >nul

echo.
echo [2/2] Starting Cloudflare Quick Tunnel...
echo.

:: Create a temporary file for cloudflared output
set "TMPFILE=%TEMP%\medsphere_cloudflared_%RANDOM%.txt"
if exist "%TMPFILE%" del "%TMPFILE%"

:: Start cloudflared quick tunnel in background and log output
start "MedSphere AI Cloudflare Tunnel" cloudflared tunnel --no-autoupdate --url http://localhost:5173 --logfile "%TMPFILE%"

echo Waiting for Cloudflare URL...
set "TUNNEL_URL="
set "MAX_TRIES=15"
set "TRIES=0"

:wait_for_url
timeout /t 2 /nobreak >nul
set /a TRIES+=1

if exist "%TMPFILE%" (
    for /f "usebackq tokens=*" %%a in (`powershell -NoProfile -Command "Select-String -LiteralPath $env:TMPFILE -Pattern 'https://[a-zA-Z0-9-]+\.trycloudflare\.com' -ErrorAction SilentlyContinue | ForEach-Object { $_.Matches.Value } | Select-Object -First 1" 2^>nul`) do (
        set "TUNNEL_URL=%%a"
        goto :found_url
    )
)

if %TRIES% lss %MAX_TRIES% goto :wait_for_url

echo [ERROR] Could not get Cloudflare Tunnel URL.
if exist "%TMPFILE%" (
    echo Check "%TMPFILE%" for errors:
    type "%TMPFILE%"
)
pause
goto :cleanup

:found_url
echo.
echo ============================================
echo   SHARE THE URL BELOW WITH YOUR TEAM
echo ============================================
echo.
echo   URL: !TUNNEL_URL!
echo.
echo ============================================
echo   SCAN QR CODE TO OPEN ON PHONE
echo ============================================
echo.

:: Generate QR code in terminal
where npx >nul 2>nul
if %ERRORLEVEL% equ 0 (
    call npx -y qrcode-terminal "!TUNNEL_URL!"
) else (
    echo [WARN] npx not found - skipping QR code generation.
)

echo.
echo No password needed - just open the link!
echo.
echo Press any key to stop the tunnel and dev server...
pause >nul

:cleanup
:: Clean up temp log and terminate spawned windows and child processes
if exist "%TMPFILE%" del "%TMPFILE%" 2>nul
taskkill /fi "WINDOWTITLE eq MedSphere AI Cloudflare Tunnel*" /t /f >nul 2>nul
taskkill /fi "WINDOWTITLE eq MedSphere AI Dev Server*" /t /f >nul 2>nul

echo.
echo Tunnel and dev server stopped.
endlocal

:: Pause slightly before closing
timeout /t 2 /nobreak >nul
