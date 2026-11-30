@echo off
setlocal EnableDelayedExpansion

title MedSphere AI - AegisRAG Live Bridge
color 0B

echo ============================================
echo   MedSphere AI - AegisRAG Live Bridge
echo ============================================
echo.

set "RAG_DIR=%~dp0services\aegis-rag\server\rust_agent"
set "RAG_EXE=%RAG_DIR%\target\release\aegis-rag-server.exe"

if not exist "%RAG_EXE%" (
    echo [ERROR] AegisRAG server binary not found at:
    echo   %RAG_EXE%
    echo Build it first with: pnpm run rag:build
    pause
    exit /b 1
)

where cloudflared >nul 2>nul
if %ERRORLEVEL% neq 0 (
    echo [ERROR] cloudflared is not installed or not in PATH.
    pause
    exit /b 1
)

where supabase >nul 2>nul
if %ERRORLEVEL% neq 0 (
    echo [ERROR] supabase CLI is not installed or not in PATH.
    pause
    exit /b 1
)

echo [1/3] Starting local AegisRAG server on http://127.0.0.1:8080 ...
start "MedSphere AI AegisRAG Server" /D "%RAG_DIR%" cmd /c "target\release\aegis-rag-server.exe"

set "HEALTH_OK="
set "MAX_HEALTH=30"
set "H_TRIES=0"

:wait_for_health
timeout /t 2 /nobreak >nul
set /a H_TRIES+=1
powershell -NoProfile -Command "try { $r = Invoke-WebRequest -Uri 'http://127.0.0.1:8080/v1/health' -UseBasicParsing -TimeoutSec 2; if ($r.StatusCode -eq 200) { exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>nul
if %ERRORLEVEL% equ 0 (
    set "HEALTH_OK=1"
    goto :health_ready
)
if %H_TRIES% lss %MAX_HEALTH% goto :wait_for_health

echo [ERROR] AegisRAG server did not respond on http://127.0.0.1:8080/v1/health
pause
goto :cleanup

:health_ready
echo AegisRAG server is healthy.
echo.
echo [2/3] Starting Cloudflare Tunnel for AegisRAG...

set "TMPFILE=%TEMP%\medsphere_aegis_cf_%RANDOM%.txt"
if exist "%TMPFILE%" del "%TMPFILE%"

start "MedSphere AI AegisRAG Tunnel" cloudflared tunnel --no-autoupdate --url http://127.0.0.1:8080 --logfile "%TMPFILE%"

echo Waiting for Cloudflare Tunnel URL...
set "TUNNEL_URL="
set "MAX_TRIES=20"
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

echo [ERROR] Could not obtain Cloudflare Tunnel URL.
if exist "%TMPFILE%" type "%TMPFILE%"
pause
goto :cleanup

:found_url
echo.
echo [3/3] Syncing AEGIS_RAG_URL and AegisRAG secrets to Supabase project tsnwshezadvtmjqjlfot...
set "SYNC_ENV=%TEMP%\medsphere_aegis_sync_%RANDOM%.env"
if exist "%SYNC_ENV%" del "%SYNC_ENV%" 2>nul
powershell -NoProfile -Command "$src = Join-Path '%RAG_DIR%' '.env'; $lines = @('AEGIS_RAG_URL=' + $env:TUNNEL_URL); if (Test-Path -LiteralPath $src) { $map = @{}; Get-Content -LiteralPath $src | ForEach-Object { $t = $_.Trim(); if ($t -and -not $t.StartsWith('#') -and $_.Contains('=')) { $p = $_.Split('=', 2); $map[$p[0].Trim()] = $p[1].Trim() } }; foreach ($k in @('AEGIS_API_KEY','MEDICARE_DOCTORS_API_KEY')) { if ($map[$k]) { $lines += ($k + '=' + $map[$k]) } }; $ai = if ($map['LLM_API_KEY']) { $map['LLM_API_KEY'] } else { $map['GEMINI_API_KEY'] }; if ($ai) { $lines += ('AI_API_KEY=' + $ai) } }; [System.IO.File]::WriteAllLines($env:SYNC_ENV, $lines, [System.Text.UTF8Encoding]::new($false))"
call supabase secrets set --project-ref tsnwshezadvtmjqjlfot --env-file "%SYNC_ENV%"
set "SYNC_RC=%ERRORLEVEL%"
if exist "%SYNC_ENV%" del "%SYNC_ENV%" 2>nul
if %SYNC_RC% neq 0 (
    echo [ERROR] Failed to update AegisRAG secrets in Supabase.
    pause
    goto :cleanup
)

echo.
echo ============================================
echo   AEGISRAG IS LIVE AND CONNECTED
echo ============================================
echo.
echo   Tunnel URL : !TUNNEL_URL!
echo   Live App   : https://med-sphere-ai.vercel.app/app/ai-assistant
echo.
echo Keep this window open during your demo.
echo Press any key to stop AegisRAG and the tunnel...
pause >nul

:cleanup
if exist "%TMPFILE%" del "%TMPFILE%" 2>nul
taskkill /fi "WINDOWTITLE eq MedSphere AI AegisRAG Tunnel*" /t /f >nul 2>nul
taskkill /fi "WINDOWTITLE eq MedSphere AI AegisRAG Server*" /t /f >nul 2>nul

echo.
echo AegisRAG server and tunnel stopped.
endlocal
timeout /t 2 /nobreak >nul
