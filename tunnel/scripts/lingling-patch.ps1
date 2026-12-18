# lingling-ipv6-guard
# Re-applies the local lingling patches after `lingling update` / reinstall
# overwrites proxy.py or tunnel.py:
#   - IPv6 resolver fix
#   - IPv4 fallback for IPv4-only APIs (NVIDIA, most API gateways)
#   - shared tunnel (the background daemon is not torn down by lingling)
#   - adopt a live tunnel (no service restart / lane re-add storm)
# Safe to run any number of times.

$ErrorActionPreference = 'Continue'

function Find-Python {
    foreach ($name in @('python', 'py')) {
        $cmd = Get-Command $name -ErrorAction SilentlyContinue
        if ($cmd) { return $cmd.Source }
    }
    return $null
}

$python = Find-Python
if (-not $python) {
    Write-Host "lingling-guard: Python was not found in PATH. Install Python 3.11+ first." -ForegroundColor Red
    exit 1
}

$proxy = $null
try {
    $proxy = (& $python -c "import lingling, os; print(os.path.join(os.path.dirname(lingling.__file__), 'proxy.py'))" 2>$null | Select-Object -First 1)
    if ($proxy) { $proxy = $proxy.Trim() }
} catch {}
if (-not $proxy -or -not (Test-Path -LiteralPath $proxy)) {
    Write-Host "lingling-guard: could not find lingling's proxy.py. Install it with: $python -m pip install lingling==2.2.0.post1" -ForegroundColor Yellow
    exit 1
}

$utf8 = New-Object System.Text.UTF8Encoding($false)
$text = Get-Content -LiteralPath $proxy -Raw

$pattern = '(?s)socket\.getaddrinfo\(\s*host,\s*port,\s*socket\.AF_UNSPEC,\s*socket\.SOCK_STREAM,?\s*\)'
$replacement = 'socket.getaddrinfo(host, port, socket.AF_INET6, socket.SOCK_STREAM)'

if ($text -match $pattern) {
    $text = [regex]::Replace($text, $pattern, $replacement)
    [System.IO.File]::WriteAllText($proxy, $text, $utf8)
    Write-Host "lingling-guard: re-applied IPv6 fix to $proxy" -ForegroundColor Green
}
elseif ($text -match 'socket\.AF_INET6,\s*socket\.SOCK_STREAM') {
    Write-Host "lingling-guard: IPv6 fix already present" -ForegroundColor DarkGray
}
else {
    Write-Host "lingling-guard: WARNING - getaddrinfo block not found in $proxy; patch by hand." -ForegroundColor Yellow
}

# Let IPv4-only hosts (NVIDIA, most API gateways) fall back off the IPv6 tunnel.
$ipv4 = Join-Path $PSScriptRoot 'lingling-ipv4-patch.py'
if (Test-Path -LiteralPath $ipv4) {
    & $python $ipv4
}

# Keep lingling from tearing down a tunnel that lingling-daemon.py is sharing
# with the desktop app (the daemon writes a `shared-tunnel` marker with its pid).
$share = Join-Path $PSScriptRoot 'lingling-share-patch.py'
if (Test-Path -LiteralPath $share) {
    & $python $share
}

# Let `lingling` adopt a tunnel that lingling-daemon.py already owns, instead of
# restarting it and flooding "The object already exists." for all 256 lanes.
$adopt = Join-Path $PSScriptRoot 'lingling-adopt-patch.py'
if (Test-Path -LiteralPath $adopt) {
    & $python $adopt
}
