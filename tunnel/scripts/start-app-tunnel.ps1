# start-app-tunnel
# EXPERIMENTAL: launches the OpenCode desktop app with lingling's rotating proxy.
# Requires lingling to be running (its window must stay open).

$ErrorActionPreference = 'Continue'

$appDir = Join-Path $env:LOCALAPPDATA 'Programs\ai.opencode.desktop'
$exe = Join-Path $appDir 'OpenCode.exe'
$cli = Join-Path $appDir 'resources\opencode-cli.exe'

Write-Host ""
Write-Host "OpenCode through lingling (experimental)" -ForegroundColor Cyan
Write-Host ""

# 1. Wait for the app to be fully closed.
if (Get-Process OpenCode -ErrorAction SilentlyContinue) {
    Write-Host "OpenCode is open. Quit it completely (all windows / tray icon)." -ForegroundColor Yellow
    Write-Host "Waiting up to 180s for it to close..." -ForegroundColor Yellow
    $deadline = (Get-Date).AddSeconds(180)
    while ((Get-Date) -lt $deadline -and (Get-Process OpenCode -ErrorAction SilentlyContinue)) {
        Start-Sleep -Milliseconds 500
    }
    if (Get-Process OpenCode -ErrorAction SilentlyContinue) {
        Write-Host "Still running - aborting. Close OpenCode and run this again." -ForegroundColor Red
        exit 1
    }
}

# 2. The tunnel must be up.
$svc = Get-Service 'WireGuardTunnel$lingling' -ErrorAction SilentlyContinue
if (-not $svc -or $svc.Status -ne 'Running') {
    Write-Host "The lingling tunnel is not running." -ForegroundColor Red
    Write-Host "Start lingling first (keep its window open), then run this again." -ForegroundColor Red
    exit 1
}

# 3. Find lingling's proxy port by probing local python listeners.
function Test-ProxyPort([int]$port) {
    try {
        $c = New-Object System.Net.Sockets.TcpClient
        $c.Connect('127.0.0.1', $port)
        $s = $c.GetStream()
        $req = [Text.Encoding]::ASCII.GetBytes("CONNECT opencode.ai:443 HTTP/1.1`r`nHost: opencode.ai:443`r`n`r`n")
        $s.Write($req, 0, $req.Length)
        $buf = New-Object byte[] 64
        $n = $s.Read($buf, 0, $buf.Length)
        $resp = [Text.Encoding]::ASCII.GetString($buf, 0, $n)
        $c.Close()
        return ($resp -match '200')
    }
    catch { return $false }
}

$ports = @()
Get-Process python -ErrorAction SilentlyContinue | ForEach-Object {
    $procId = $_.Id
    Get-NetTCPConnection -OwningProcess $procId -State Listen -ErrorAction SilentlyContinue |
        Where-Object { $_.LocalAddress -eq '127.0.0.1' } |
        ForEach-Object { $ports += $_.LocalPort }
}

$proxyPort = $null
foreach ($p in ($ports | Select-Object -Unique)) {
    if (Test-ProxyPort $p) { $proxyPort = $p; break }
}

if (-not $proxyPort) {
    Write-Host "Could not find lingling's proxy. Is lingling still running?" -ForegroundColor Red
    exit 1
}
Write-Host "Found lingling proxy on 127.0.0.1:$proxyPort" -ForegroundColor Green

# 4. Stop the shared background service so it restarts with the proxy env.
if (Test-Path $cli) { & $cli service stop 2>$null | Out-Null }

# 5. Launch the app with the proxy environment.
$env:HTTPS_PROXY = "http://127.0.0.1:$proxyPort"
$env:HTTP_PROXY  = "http://127.0.0.1:$proxyPort"
$env:ALL_PROXY   = "http://127.0.0.1:$proxyPort"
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
Write-Host "Launched OpenCode through the tunnel." -ForegroundColor Green
Write-Host "Keep the lingling window open while you use the app." -ForegroundColor Yellow
Write-Host "If the app has no network, lingling probably exited - close and rerun this." -ForegroundColor Yellow
Write-Host ""
