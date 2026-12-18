@echo off
set "CLI=%LOCALAPPDATA%\Programs\ai.opencode.desktop\resources\opencode-cli.exe"
if not exist "%CLI%" (
  echo OpenCode CLI was not found at "%CLI%".
  echo Install OpenCode Desktop first, or add the NVIDIA key in the app settings.
  pause
  exit /b 1
)
"%CLI%" auth login nvidia --method key
echo.
echo Press any key to close this window.
pause >nul
