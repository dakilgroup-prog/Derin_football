@echo off
title FPO - AI Voice Soccer 3D
cd /d "%~dp0"
set "NODE_EXE=C:\Program Files\nodejs\node.exe"
if not exist "%NODE_EXE%" set "NODE_EXE=node"

:: If FPO server is already listening on port 5173, just open the game immediately!
netstat -ano | findstr ":5173 " | findstr "LISTENING" >nul 2>&1
if %ERRORLEVEL% EQU 0 (
    start "" "http://localhost:5173"
    exit /b 0
)

echo ========================================================
echo   FPO - AI Voice Soccer 3D (Live Server)
echo   Opening http://localhost:5173 in your browser...
echo   Keep this window minimized while playing.
echo ========================================================

:: Start optional Free Neural TTS sidecar quietly if port 8765 is free
netstat -ano | findstr ":8765 " | findstr "LISTENING" >nul 2>&1
if %ERRORLEVEL% NEQ 0 (
    start "" /B "%NODE_EXE%" "%~dp0scripts\free_tts_server.mjs" >nul 2>&1
)

:: Open browser automatically once Vite binds port 5173
start "" /B cmd /c "ping 127.0.0.1 -n 3 >nul & start http://localhost:5173"

:: Run Vite server
"%NODE_EXE%" "%~dp0node_modules\vite\bin\vite.js" --port 5173 --host 127.0.0.1
