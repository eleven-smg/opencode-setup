# lingling2-setup.ps1
# Installs a SECOND, independent lingling tunnel (instance 2) so it can run
# alongside the first one without either killing the other's WireGuard service.
#
#   1. In Route64, create a NEW tunnel and download its .conf
#      (do not reuse an existing one -- same address = same tunnel = conflict)
#   2. Copy the routed /56 from "List IP subnets"
#   3. Run:
#        lingling2-setup.ps1 -Config "$HOME\Downloads\wg2.conf" -Prefix 2a11:xxxx:xxxx:xxxx::/56
#
# Then launch the app against it with:  opencode-tunnel -Alt

param(
    [Parameter(Mandatory = $true)][string]$Config,
    [Parameter(Mandatory = $true)][string]$Prefix
)

$ErrorActionPreference = 'Stop'

$lingling = (Get-Command lingling -ErrorAction SilentlyContinue).Source
if (-not $lingling) {
    $py = Get-Command python -ErrorAction SilentlyContinue
    if ($py) {
        $candidate = Join-Path (Split-Path $py.Source) 'Scripts\lingling.exe'
        if (Test-Path $candidate) { $lingling = $candidate }
    }
}
if (-not $lingling -or -not (Test-Path $lingling)) {
    Write-Host "lingling.exe not found. Install it first: python -m pip install lingling==2.2.0.post1" -ForegroundColor Red
    exit 1
}
$folder   = Join-Path $env:TEMP 'lingling2-data'
$service  = 'WireGuardTunnel$lingling2'

if (-not (Test-Path $Config)) {
    Write-Host "WireGuard config not found: $Config" -ForegroundColor Red
    exit 1
}

if ($Prefix -notmatch '^[0-9a-fA-F:]+/\d+$') {
    Write-Host "Prefix must look like 2a11:6c7:1106:cd00::/56 (got '$Prefix')" -ForegroundColor Red
    exit 1
}

# Refuse to reuse the existing tunnel: same Address/PrivateKey means the second
# service would fight the first one for the same interface.
$existing = Join-Path $env:TEMP 'lingling-data\lingling.conf'
if (Test-Path $existing) {
    $a = (Get-Content $Config -Raw)
    $b = (Get-Content $existing -Raw)

    $addrA = ([regex]::Match($a, '(?im)^Address\s*=\s*(\S+)')).Groups[1].Value
    $addrB = ([regex]::Match($b, '(?im)^Address\s*=\s*(\S+)')).Groups[1].Value

    if ($addrA -and $addrA -eq $addrB) {
        Write-Host ""
        Write-Host "That config is the SAME tunnel as instance 1 (Address = $addrA)." -ForegroundColor Red
        Write-Host "Create a second tunnel in Route64 and use its .conf instead." -ForegroundColor Red
        exit 1
    }
}

if (Test-Path (Join-Path $folder 'profile.json')) {
    Write-Host "Instance 2 is already set up. To replace it: lingling2-setup.ps1 ... (or delete $folder)" -ForegroundColor Yellow
    exit 1
}

Write-Host ""
Write-Host "Installing lingling instance 2" -ForegroundColor Cyan
Write-Host ("  config  : " + $Config)
Write-Host ("  prefix  : " + $Prefix)
Write-Host ("  service : " + $service)
Write-Host ("  data    : " + $folder)
Write-Host ""
Write-Host "Click YES on the Windows admin (UAC) prompt." -ForegroundColor Yellow
Write-Host ""

$env:LINGLING_APP     = 'lingling2'
$env:LINGLING_NAME    = 'Lingling2'
$env:LINGLING_SERVICE = 'lingling2'
$env:LINGLING_CONFIG  = 'lingling2.conf'

try {
    & $lingling setup --config $Config --prefix $Prefix --yes
    $code = $LASTEXITCODE
}
finally {
    foreach ($name in 'LINGLING_APP', 'LINGLING_NAME', 'LINGLING_SERVICE', 'LINGLING_CONFIG') {
        Remove-Item ("Env:\" + $name) -ErrorAction SilentlyContinue
    }
}

if ($code -ne 0) {
    Write-Host ""
    Write-Host "Setup failed (exit $code)." -ForegroundColor Red
    Write-Host ("Details: " + (Join-Path $folder 'wireguard-install.log')) -ForegroundColor DarkGray
    exit $code
}

Write-Host ""
$svc = Get-Service $service -ErrorAction SilentlyContinue
if ($svc) {
    Write-Host ("Instance 2 installed. Service " + $service + " is " + $svc.Status + ".") -ForegroundColor Green
} else {
    Write-Host "Installed, but the service was not found yet. Check with: opencode-tunnel -Alt -Check" -ForegroundColor Yellow
}

Write-Host ""
Write-Host "Next:  opencode-tunnel -Alt" -ForegroundColor Cyan
Write-Host ""
