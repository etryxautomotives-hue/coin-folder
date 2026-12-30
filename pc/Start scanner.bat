@echo off
title Coin scanner
cd /d "%~dp0"
where py >nul 2>nul && (py -3 coin_scanner.py) || (python coin_scanner.py)
if errorlevel 1 echo Python is missing or the scanner stopped. Get Python from python.org, then try again.
pause
