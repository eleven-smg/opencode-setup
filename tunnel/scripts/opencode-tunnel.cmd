@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0opencode-tunnel.ps1" %*
if errorlevel 1 pause
