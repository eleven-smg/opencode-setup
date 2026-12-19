# Installs the Hex active-model tray indicator and starts it hidden.
# Run: powershell -NoProfile -ExecutionPolicy Bypass -File .\install-hex-model-indicator.ps1
# Remove: powershell -NoProfile -ExecutionPolicy Bypass -File .\install-hex-model-indicator.ps1 -Uninstall

param([switch]$Uninstall)

$ErrorActionPreference = 'Stop'

$source = Join-Path $PSScriptRoot 'hex-model-indicator.ps1'
$installDir = Join-Path $env:LOCALAPPDATA 'HexVoiceIndicator'
$scriptDest = Join-Path $installDir 'hex-model-indicator.ps1'
$vbsPath = Join-Path $installDir 'start-hex-model-indicator.vbs'
$startupDir = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup'
$shortcutPath = Join-Path $startupDir 'Hex Voice Indicator.lnk'

function Stop-Indicator {
    Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
        Where-Object {
            $_.Name -match '^(powershell|pwsh)\.exe$' -and
            $_.CommandLine -and $_.CommandLine.IndexOf($scriptDest, [StringComparison]::OrdinalIgnoreCase) -ge 0
        } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}

if ($Uninstall) {
    Stop-Indicator
    Remove-Item -Force -ErrorAction SilentlyContinue $shortcutPath, $vbsPath, $scriptDest
    Write-Output "Removed the Hex active-model indicator startup entry and watcher."
    exit 0
}

if (-not (Test-Path $source)) { throw "Missing watcher script: $source" }

New-Item -ItemType Directory -Force -Path $installDir | Out-Null
New-Item -ItemType Directory -Force -Path $startupDir | Out-Null

Stop-Indicator
Copy-Item -Path $source -Destination $scriptDest -Force

$vbs = @"
Set sh = CreateObject("WScript.Shell")
sh.Run "powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -WindowStyle Hidden -File ""$scriptDest""", 0, False
"@
Set-Content -Path $vbsPath -Value $vbs -Encoding ASCII

$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($shortcutPath)
$shortcut.TargetPath = Join-Path $env:WINDIR 'System32\wscript.exe'
$shortcut.Arguments = "`"$vbsPath`""
$shortcut.WorkingDirectory = $installDir
$shortcut.WindowStyle = 7
$shortcut.Description = 'Shows the active Hex voice model when Ctrl+Alt+M switches between Nemotron and Parakeet'
$shortcut.Save()

$launchCommand = "wscript.exe `"$vbsPath`""
$launch = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $launchCommand }
if ($launch.ReturnValue -ne 0) { throw "Could not start the watcher (Win32_Process.Create returned $($launch.ReturnValue))." }
Start-Sleep -Milliseconds 1800

$running = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
    Where-Object {
        $_.Name -match '^(powershell|pwsh)\.exe$' -and
        $_.CommandLine -and $_.CommandLine.IndexOf($scriptDest, [StringComparison]::OrdinalIgnoreCase) -ge 0
    }

if ($running) {
    Write-Output ("Installed. Watcher running as PID {0}." -f (($running | Select-Object -First 1).ProcessId))
    Write-Output "Startup shortcut: $shortcutPath"
    Write-Output "Event log: $(Join-Path $installDir 'events.log')"
} else {
    Write-Error "Watcher did not stay running. Check $(Join-Path $installDir 'error.log')."
    exit 1
}
