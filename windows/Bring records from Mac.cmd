@echo off
title Fast Fleet
cd /d "%~dp0"
if not exist "files\node.exe" (
  echo Extract the zip file first: right-click it and choose "Extract All".
  pause
  exit /b 1
)
if "%~1"=="" (
  echo Drag the backup file from the Mac onto this file.
  pause
  exit /b 1
)
set "FAST_FLEET_DATA=%LOCALAPPDATA%\Fast Fleet\db"
"files\node.exe" "files\app\restore.ts" "%~1"
pause
