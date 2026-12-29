@echo off
title Fast Fleet
cd /d "%~dp0"
if not exist "files\node.exe" (
  echo Extract the zip file first: right-click it and choose "Extract All".
  pause
  exit /b 1
)
"files\node.exe" "files\launch.mjs"
if not "%errorlevel%"=="0" pause
