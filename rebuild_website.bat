@echo off
title Rebuild & Start FranchisePro
cd /d "%~dp0frontend"
echo Building website (frontend/dist)...
call npm run build
if errorlevel 1 (
    echo.
    echo Build failed! Press any key to close.
    pause
    exit /b 1
)
cd /d "%~dp0"
call run.bat
