@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-app-tunnel.ps1" %*
pause
