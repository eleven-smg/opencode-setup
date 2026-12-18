# opencode-tunnel.ps1
# Launches the OpenCode desktop app through lingling's rotating tunnel.
#
# lingling itself is built to wrap the OpenCode CLI: it spawns its own TUI,
# opens a "proof" console, and shuts the whole tunnel down when either closes.
# That breaks the desktop app, so we run lingling-daemon.py instead: it owns the
# WireGuard tunnel plus a proxy on a FIXED port, and rotates lanes when the app
# hits the free-message limit.
#
# lingling's own window may now stay open at the same time: while the daemon is
# alive it marks the tunnel "shared" and lingling leaves it up on exit.
#
#   opencode-tunnel.ps1            -> start the tunnel daemon + launch the app
#   opencode-tunnel.ps1 -Check     -> show tunnel / daemon / recent traffic
#   opencode-tunnel.ps1 -Alt       -> same, but for the second lingling instance
#                                     (lingling2 / port 47832 / own tunnel)
#   opencode-tunnel.ps1 -Restart   -> reload the daemon (picks up new settings)

param(
    [switch]$Check,
    [switch]$Restart,
    [switch]$Alt
)

$ErrorActionPreference = 'Continue'

$appDir    = Join-Path $env:LOCALAPPDATA 'Programs\ai.opencode.desktop'
$exe       = Join-Path $appDir 'OpenCode.exe'
$cli       = Join-Path $appDir 'resources\opencode-cli.exe'
$daemon    = Join-Path $env:LOCALAPPDATA 'bin\lingling-daemon.py'

# Each lingling instance is namespaced by its own env vars, so the two never
# share a WireGuard service, a data folder, or a port.
if ($Alt) {
    $inst   = 'lingling2'
    $label  = 'Lingling2'
    $port   = 47832
} else {
    $inst   = 'lingling'
    $label  = 'Lingling'
    $port   = 47831
}

$svc       = 'WireGuardTunnel$' + $inst
$folder    = Join-Path $env:TEMP ($inst + '-data')
$log       = Join-Path $folder 'route.log'
$daemonLog = Join-Path $folder 'daemon.log'
$state     = Join-Path $folder 'daemon.json'

function Write-Head($text) {
    Write-Host ""
    Write-Host $text -ForegroundColor Cyan
    Write-Host ("-" * $text.Length) -ForegroundColor DarkGray
}

function Test-Port([int]$p) {
    try {
        $c = New-Object System.Net.Sockets.TcpClient
        $c.Connect('127.0.0.1', $p)
        $c.Close()
        return $true
    }
    catch { return $false }
}

function Get-Pythonw {
    $cmd = Get-Command pythonw.exe -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    $py = Get-Command py -ErrorAction SilentlyContinue
    if ($py) {
        try {
            $found = (& py -3 -c "import os, sys; print(os.path.join(os.path.dirname(sys.executable), 'pythonw.exe'))" 2>$null | Select-Object -First 1)
            if ($found -and (Test-Path $found.Trim())) { return $found.Trim() }
        } catch {}
    }
    $fallback = Join-Path $env:LOCALAPPDATA 'Programs\Python\Python311\pythonw.exe'
    if (Test-Path $fallback) { return $fallback }
    return 'pythonw.exe'
}

# lingling's own launcher may run alongside the daemon: the daemon marks the
# tunnel shared, and the patched guard then leaves it up when lingling exits.
function Get-Lingling {
    Get-CimInstance Win32_Process -Filter "Name='python.exe' or Name='pythonw.exe' or Name='lingling.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -and $_.CommandLine -match 'lingling' -and $_.CommandLine -notmatch 'lingling-daemon|lingling-relay|lingling-share' }
}

function Start-Daemon {
    $pythonw = Get-Pythonw
    if (-not (Test-Path $pythonw)) { return $false }
    if (-not (Test-Path $daemon)) { return $false }

    # Namespace the second instance: its own data folder, service and config.
    if ($Alt) {
        $env:LINGLING_APP         = $inst
        $env:LINGLING_NAME        = $label
        $env:LINGLING_SERVICE     = $inst
        $env:LINGLING_CONFIG      = ($inst + '.conf')
        $env:LINGLING_DAEMON_PORT = "$port"
    }

    try {
        # Run elevated: then a dropped tunnel can be restarted with `sc start`
        # without another UAC prompt in the middle of a session.
        try {
            Start-Process -FilePath $pythonw -ArgumentList "`"$daemon`"" -WindowStyle Hidden -Verb RunAs
        }
        catch {
            Start-Process -FilePath $pythonw -ArgumentList "`"$daemon`"" -WindowStyle Hidden
        }

        # Re-adding the lane addresses after a tunnel restart takes 3-5 minutes
        # on a slow machine, so allow plenty of time before giving up.
        $deadline = (Get-Date).AddSeconds(600)
        while ((Get-Date) -lt $deadline) {
            if (Test-Port $port) { return $true }
            Start-Sleep -Milliseconds 500
        }
        return $false
    }
    finally {
        # Keep the app's environment clean; the daemon already has its own copy.
        if ($Alt) {
            foreach ($name in 'LINGLING_APP', 'LINGLING_NAME', 'LINGLING_SERVICE', 'LINGLING_CONFIG', 'LINGLING_DAEMON_PORT') {
                Remove-Item ("Env:\" + $name) -ErrorAction SilentlyContinue
            }
        }
    }
}

# ---------------------------------------------------------------- check mode
if ($Check) {
    Write-Head ("lingling tunnel status" + $(if ($Alt) { " (instance 2: $label)" } else { "" }))

    $s = Get-Service $svc -ErrorAction SilentlyContinue
    if ($s) {
        $color = if ($s.Status -eq 'Running') { 'Green' } else { 'Red' }
        Write-Host ("WireGuard tunnel : " + $s.Status + "  (" + $svc + ")") -ForegroundColor $color
    } else {
        Write-Host ("WireGuard tunnel : service not installed  (" + $svc + ")") -ForegroundColor Red
        if ($Alt) { Write-Host "                   run lingling2-setup.ps1 first" -ForegroundColor DarkGray }
    }

    if (Test-Port $port) {
        Write-Host ("Tunnel daemon    : 127.0.0.1:$port (up)") -ForegroundColor Green
    } else {
        Write-Host ("Tunnel daemon    : 127.0.0.1:$port (down)") -ForegroundColor Red
    }

    if (Test-Path $state) {
        $info = Get-Content $state -Raw | ConvertFrom-Json
        Write-Host ("Lane             : " + $info.lane)
        Write-Host ("Watching         : " + $info.database)
    }

    if (-not $Alt) {
        $ling = Get-Lingling
        $shared = Test-Path (Join-Path $folder 'shared-tunnel')
        if ($ling -and $shared) {
            Write-Host ("lingling launcher: running (pid " + ($ling.ProcessId -join ', ') + ") - sharing the tunnel (safe)") -ForegroundColor Green
        } elseif ($ling) {
            Write-Host ("lingling launcher: running (pid " + ($ling.ProcessId -join ', ') + ") - it owns the tunnel; start the daemon to share it") -ForegroundColor Yellow
        } else {
            Write-Host "lingling launcher: not running"
        }
    }

    $app = Get-Process OpenCode -ErrorAction SilentlyContinue
    Write-Host ("Desktop app      : " + $(if ($app) { 'open' } else { 'closed' }))

    if (Test-Path $daemonLog) {
        Write-Host ""
        Write-Host "Daemon log (last 4):" -ForegroundColor Cyan
        Get-Content $daemonLog -Tail 4 | ForEach-Object { Write-Host ("  " + $_) -ForegroundColor DarkGray }
    }

    if (Test-Path $log) {
        Write-Host ""
        Write-Host "Recent traffic through the tunnel:" -ForegroundColor Cyan
        Get-Content $log -Tail 6 | ForEach-Object {
            $o = $_ | ConvertFrom-Json
            if ($o.kind -eq 'open' -or $o.kind -eq 'switch') {
                Write-Host ("  " + $o.clock + "  " + $o.kind + "  " + $o.host + "  lane " + $o.lane) -ForegroundColor DarkGray
            }
        }
    }
    exit 0
}

# ---------------------------------------------------------------- start mode
Write-Head ("OpenCode through lingling (experimental)" + $(if ($Alt) { " - instance 2: $label" } else { "" }))

# 1. Make sure the tunnel daemon is up. It adopts a tunnel that lingling already
#    started, and marks it shared so lingling will not tear it down on exit.
$info = $null
if (Test-Path $state) {
    try { $info = Get-Content $state -Raw | ConvertFrom-Json } catch { $info = $null }
}

if ($Restart -and $info -and $info.pid) {
    Write-Host "restarting the tunnel daemon (picking up new settings)..." -ForegroundColor Yellow
    Stop-Process -Id $info.pid -Force -ErrorAction SilentlyContinue
    Start-Sleep -Milliseconds 700
    if (Get-Process -Id $info.pid -ErrorAction SilentlyContinue) {
        # It is running elevated, so stopping it needs an elevated helper.
        Start-Process -FilePath 'powershell' -Verb RunAs -Wait -WindowStyle Hidden `
            -ArgumentList '-NoProfile', '-Command', ("Stop-Process -Id " + $info.pid + " -Force")
    }
    Start-Sleep -Seconds 1
}

if (-not (Test-Port $port)) {
    Write-Host "starting the tunnel daemon..." -ForegroundColor Yellow
    Write-Host "Click YES on the Windows admin (UAC) prompt if one appears." -ForegroundColor Yellow

    if (-not (Start-Daemon)) {
        Write-Host ""
        Write-Host "The tunnel daemon did not come up." -ForegroundColor Red
        Write-Host "Check $daemonLog for the reason." -ForegroundColor Red
        Read-Host "Press Enter to close"
        exit 1
    }
}
Write-Host "tunnel daemon is up on 127.0.0.1:$port" -ForegroundColor Green

# 2. The app must be fully closed so it picks up the proxy environment.
if (Get-Process OpenCode -ErrorAction SilentlyContinue) {
    Write-Host ""
    Write-Host "OpenCode is still open." -ForegroundColor Yellow
    Write-Host "Quit it completely (close every window, and the tray icon)." -ForegroundColor Yellow
    Write-Host "Waiting up to 3 minutes..." -ForegroundColor Yellow

    $deadline = (Get-Date).AddSeconds(180)
    while ((Get-Date) -lt $deadline -and (Get-Process OpenCode -ErrorAction SilentlyContinue)) {
        Start-Sleep -Milliseconds 700
    }
    if (Get-Process OpenCode -ErrorAction SilentlyContinue) {
        Write-Host "Still running - stopping here. Close OpenCode and run this again." -ForegroundColor Red
        Read-Host "Press Enter to close"
        exit 1
    }
}

# 3. Drop the old background server so it restarts under the proxy environment.
if (Test-Path $cli) { & $cli service stop 2>$null | Out-Null }
Get-Process opencode-cli -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 800

# 4. Launch the app with the daemon's fixed port inherited by all its servers.
$env:HTTPS_PROXY = "http://127.0.0.1:$port"
$env:HTTP_PROXY  = "http://127.0.0.1:$port"
$env:ALL_PROXY   = "http://127.0.0.1:$port"
# NVIDIA and One AI API Key are IPv4-only; the lingling tunnel is IPv6-only,
# so send those two hosts straight out instead of through the proxy.
$env:NO_PROXY    = 'localhost,127.0.0.1,::1,api.oneaiapikey.com,integrate.api.nvidia.com,api.github.com,github.com,api.individual.githubcopilot.com,api.enterprise.githubcopilot.com,copilot-proxy.githubusercontent.com'
$env:no_proxy    = 'localhost,127.0.0.1,::1,api.oneaiapikey.com,integrate.api.nvidia.com,api.github.com,github.com,api.individual.githubcopilot.com,api.enterprise.githubcopilot.com,copilot-proxy.githubusercontent.com'

# One AI API Key credential for the custom `oneai` provider.
if (-not $env:ONEAIAPIKEY_API_KEY) {
    $env:ONEAIAPIKEY_API_KEY = [Environment]::GetEnvironmentVariable('ONEAIAPIKEY_API_KEY', 'User')
}

Start-Process -FilePath $exe

Write-Host ""
Write-Host "OpenCode launched through the tunnel." -ForegroundColor Green
Write-Host ""
Write-Host "The tunnel runs as a background daemon, so it no longer dies with a" -ForegroundColor DarkGray
Write-Host "console window. Lanes rotate automatically when you hit the free limit." -ForegroundColor DarkGray
Write-Host ""
Write-Host "To go back to normal (no tunnel): quit the app and open it from" -ForegroundColor DarkGray
Write-Host "your usual shortcut - it will not use the proxy." -ForegroundColor DarkGray
Write-Host ""
Start-Sleep -Seconds 2
