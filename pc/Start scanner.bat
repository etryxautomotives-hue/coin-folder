@echo off
title Esergo coin scanner
cd /d "%~dp0"
set "NODE=node"
where node >nul 2>nul || set "NODE=C:\Program Files\nodejs\node.exe"
"%NODE%" coin_scanner.mjs
echo.
echo The scanner stopped.
pause
