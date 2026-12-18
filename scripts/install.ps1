# install.ps1 - install this OpenCode setup on a Windows PC.
#
# No tunnel (default):
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\install.ps1
#
# Optional tunnel (WireGuard + lingling):
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\install.ps1 -Tunnel tunnel
#
# Optional keys (otherwise add them in the OpenCode app or with scripts\login-nvidia.cmd):
#   ... -NvidiaKey "nvapi-..." -OneAiKey "..." -OpenRouterKey "..." -AgentRouterKey "..."
#
# Nothing here restarts OpenCode, stops running work, or touches an existing tunnel.

param(
    [ValidateSet("none", "tunnel")]
    [string]$Tunnel = "none",
    [string]$NvidiaKey = "",
    [string]$OneAiKey = "",
    [string]$OpenRouterKey = "",
    [string]$AgentRouterKey = "",
    [string]$WgConf = "",
    [string]$TunnelPrefix = "",
    [switch]$SkipBrowse,
    [switch]$SkipRea,
    [switch]$SkipVoice,
    [switch]$Force
)

$ErrorActionPreference = "Stop"

$Repo       = Split-Path -Parent $PSScriptRoot
$HomeDir    = $env:USERPROFILE
$ConfigDir  = Join-Path $HomeDir ".config\opencode"
$SecretsDir = Join-Path $ConfigDir ".secrets"
$AgentsDir  = Join-Path $ConfigDir "agents"
$PluginsDir = Join-Path $ConfigDir "plugins"
$BinDir     = Join-Path $env:LOCALAPPDATA "bin"
$Stamp      = Get-Date -Format "yyyyMMdd-HHmmss"
$Utf8NoBom  = New-Object System.Text.UTF8Encoding($false)

function Write-Step([string]$Text) {
    Write-Host ""
    Write-Host "== $Text ==" -ForegroundColor Cyan
}

function Write-Ok([string]$Text) { Write-Host "  OK  $Text" -ForegroundColor Green }
function Write-Warn([string]$Text) { Write-Host "  !!  $Text" -ForegroundColor Yellow }

function Backup-File([string]$Path) {
    if (Test-Path -LiteralPath $Path) {
        $backup = "$Path.bak-setup-$Stamp"
        Copy-Item -LiteralPath $Path -Destination $backup -Force
        Write-Host "  backed up $Path -> $backup" -ForegroundColor DarkGray
    }
}

function Copy-Tree([string]$Source, [string]$Destination, [string[]]$ExcludeNames = @()) {
    New-Item -ItemType Directory -Force -Path $Destination | Out-Null
    $items = Get-ChildItem -LiteralPath $Source -Force
    foreach ($item in $items) {
        if ($ExcludeNames -contains $item.Name) { continue }
        $target = Join-Path $Destination $item.Name
        if ($item.PSIsContainer) {
            Copy-Tree $item.FullName $target $ExcludeNames
        }
        else {
            Copy-Item -LiteralPath $item.FullName -Destination $target -Force
        }
    }
}

function Save-KeyFile([string]$Name, [string]$Value) {
    if (-not $Value) { return $false }
    New-Item -ItemType Directory -Force -Path $SecretsDir | Out-Null
    [System.IO.File]::WriteAllText((Join-Path $SecretsDir $Name), $Value.Trim(), $Utf8NoBom)
    Write-Ok "saved $Name"
    return $true
}

function Read-KeyFile([string]$Name) {
    $path = Join-Path $SecretsDir $Name
    if (Test-Path -LiteralPath $path) {
        return (Get-Content -LiteralPath $path -Raw).Trim()
    }
    return ""
}

function Find-OpenCodeCli {
    $cli = Join-Path $env:LOCALAPPDATA "Programs\ai.opencode.desktop\resources\opencode-cli.exe"
    if (Test-Path -LiteralPath $cli) { return $cli }
    return $null
}

function Test-NvidiaCredential {
    $cli = Find-OpenCodeCli
    if (-not $cli) { return $false }
    try {
        $out = (& $cli auth list 2>$null | Out-String)
        return ($out -match '(?m)^\s*Nvidia\s')
    }
    catch { return $false }
}

function Import-NvidiaCredential([string]$Key) {
    $cli = Find-OpenCodeCli
    if (-not $cli) {
        Write-Warn "OpenCode CLI not found; add the NVIDIA key in the app after installing OpenCode."
        return $false
    }
    $tmp = [System.IO.Path]::GetTempFileName()
    try {
        $id = "cred_" + ([guid]::NewGuid().ToString("N").Substring(0, 26))
        $entry = @{
            id            = $id
            integrationID = "nvidia"
            label         = "Nvidia"
            active        = $true
            value         = @{ type = "key"; key = $Key.Trim() }
        }
        $json = ConvertTo-Json -InputObject @($entry) -Depth 6
        [System.IO.File]::WriteAllText($tmp, $json, $Utf8NoBom)
        $out = (& $cli auth import $tmp --standalone 2>&1 | Out-String)
        if ($LASTEXITCODE -eq 0) {
            Write-Ok "saved NVIDIA credential"
            return $true
        }
        Write-Warn "Could not import NVIDIA credential automatically. Run scripts\login-nvidia.cmd in a terminal and paste the key there."
        return $false
    }
    catch {
        Write-Warn "Could not import NVIDIA credential: $($_.Exception.Message). Run scripts\login-nvidia.cmd."
        return $false
    }
    finally {
        Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
    }
}

Write-Host ""
Write-Host "OpenCode setup installer" -ForegroundColor Cyan
Write-Host "  Repo:        $Repo"
Write-Host "  Config:      $ConfigDir"
Write-Host "  Tunnel mode: $Tunnel"
Write-Host ""

# ---------------------------------------------------------------- 1. folders
Write-Step "Creating folders"
New-Item -ItemType Directory -Force -Path $ConfigDir, $SecretsDir, $AgentsDir, $PluginsDir | Out-Null
Write-Ok $ConfigDir

# ---------------------------------------------------------------- 2. keys
Write-Step "Saving API keys"
$haveOneAi = (Read-KeyFile "oneai-key") -ne ""
$haveOpenRouter = (Read-KeyFile "openrouter-key") -ne ""
$haveAgentRouter = (Read-KeyFile "agentrouter-key") -ne ""
$haveNvidia = Test-NvidiaCredential

if ($OneAiKey) { $haveOneAi = Save-KeyFile "oneai-key" $OneAiKey }
if ($OpenRouterKey) { $haveOpenRouter = Save-KeyFile "openrouter-key" $OpenRouterKey }
if ($AgentRouterKey) { $haveAgentRouter = Save-KeyFile "agentrouter-key" $AgentRouterKey }

# One AI also uses the ONEAIAPIKEY_API_KEY environment variable.
if ($haveOneAi) {
    $oneAi = Read-KeyFile "oneai-key"
    try {
        [Environment]::SetEnvironmentVariable("ONEAIAPIKEY_API_KEY", $oneAi, "User")
        $env:ONEAIAPIKEY_API_KEY = $oneAi
        Write-Ok "ONEAIAPIKEY_API_KEY user environment variable is set"
    }
    catch { Write-Warn "Could not set ONEAIAPIKEY_API_KEY: $($_.Exception.Message)" }
}

if ($NvidiaKey) {
    if (Test-NvidiaCredential) {
        Write-Ok "NVIDIA credential already present; left unchanged"
        $haveNvidia = $true
    }
    else {
        $haveNvidia = Import-NvidiaCredential $NvidiaKey
    }
}

if (-not $haveNvidia) { Write-Warn "NVIDIA key missing: run scripts\login-nvidia.cmd in a terminal (paste the key there) or add Nvidia in the OpenCode app." }
if (-not $haveOneAi) { Write-Warn "One AI key missing: save it to $SecretsDir\oneai-key and rerun with -OneAiKey or run scripts\set-keys.ps1." }
if (-not $haveOpenRouter) { Write-Warn "OpenRouter key missing (only needed for openrouter/openrouter/free): save it to $SecretsDir\openrouter-key." }
if (-not $haveAgentRouter) { Write-Warn "AgentRouter key missing (optional; only for the coder profile): save it to $SecretsDir\agentrouter-key." }

# ---------------------------------------------------------------- 3. config
Write-Step "Installing opencode.json"
$configTarget = Join-Path $ConfigDir "opencode.json"
Backup-File $configTarget
$template = Get-Content -LiteralPath (Join-Path $Repo "config\opencode.json") -Raw
$escapedHome = $HomeDir.Replace("\", "\\")
$rendered = $template.Replace("__HOME__", $escapedHome)
[System.IO.File]::WriteAllText($configTarget, $rendered, $Utf8NoBom)
Write-Ok "wrote $configTarget"

Write-Step "Installing agents and AGENTS.md"
Copy-Item -Path (Join-Path $Repo "config\agents\*.md") -Destination $AgentsDir -Force
Write-Ok "agents copied to $AgentsDir"
$agentsTarget = Join-Path $ConfigDir "AGENTS.md"
Backup-File $agentsTarget
Copy-Item -LiteralPath (Join-Path $Repo "config\AGENTS.md") -Destination $agentsTarget -Force
Write-Ok "wrote $agentsTarget"

# ---------------------------------------------------------------- 4. plugins
Write-Step "Installing plugins (router, rescue, voice)"
foreach ($name in @("router", "rescue", "voice")) {
    if ($name -eq "voice" -and $SkipVoice) { Write-Warn "voice skipped"; continue }
    $src = Join-Path $Repo "plugins\$name"
    $dst = Join-Path $PluginsDir $name
    if (-not (Test-Path -LiteralPath $src)) { Write-Warn "plugin folder missing: $src"; continue }

    # Keep existing per-chat rescue rules/options unless -Force is given.
    $preserved = @{}
    if ($name -eq "rescue" -and -not $Force) {
        foreach ($keep in @("policies.json", "options.json")) {
            $existing = Join-Path $dst $keep
            if (Test-Path -LiteralPath $existing) {
                $preserved[$keep] = [System.IO.File]::ReadAllBytes($existing)
            }
        }
    }

    if (Test-Path -LiteralPath $dst) {
        Backup-File (Join-Path $dst "index.ts")
    }
    New-Item -ItemType Directory -Force -Path $dst | Out-Null
    Copy-Tree $src $dst @("node_modules")

    foreach ($keep in $preserved.Keys) {
        [System.IO.File]::WriteAllBytes((Join-Path $dst $keep), $preserved[$keep])
        Write-Warn "kept existing plugins\rescue\$keep (use -Force to replace it with the default)"
    }
    Write-Ok "$name -> $dst"
}

# ---------------------------------------------------------------- 5. browse MCP
Write-Step "Installing browse (use your real Chrome)"
$browseExe = Join-Path $HomeDir ".local\bin\browse.exe"
if ($SkipBrowse) {
    Write-Warn "browse skipped; install later with: irm https://opencode.ai/browse/install.ps1 | iex"
}
elseif (Test-Path -LiteralPath $browseExe) {
    Write-Ok "browse already installed at $browseExe"
}
else {
    try {
        Write-Host "  running the official browse installer (downloads browse.exe)..." -ForegroundColor DarkGray
        & powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://opencode.ai/browse/install.ps1 | iex"
        if (Test-Path -LiteralPath $browseExe) { Write-Ok "browse installed at $browseExe" }
        else { Write-Warn "browse installer finished but browse.exe was not found. Run: irm https://opencode.ai/browse/install.ps1 | iex" }
    }
    catch {
        Write-Warn "browse install failed: $($_.Exception.Message). Run in PowerShell: irm https://opencode.ai/browse/install.ps1 | iex"
    }
}
Write-Host "  Remember to add the OpenCode Browse extension in Chrome: https://opencode.ai/browse" -ForegroundColor DarkGray

# ---------------------------------------------------------------- 6. REA MCP
Write-Step "Installing REA (reverse-engineering MCP + skill)"
$nodeDir = Join-Path $HomeDir ".local\node24"
$nodeExe = Join-Path $nodeDir "node.exe"
$reaEntry = Join-Path $nodeDir "node_modules\rea-agents\scripts\rea.mjs"
if ($SkipRea) {
    Write-Warn "REA skipped"
}
else {
    try {
        if (-not (Test-Path -LiteralPath $nodeExe)) {
            $nodeVersion = "24.23.0"
            $zipUrl = "https://nodejs.org/dist/v$nodeVersion/node-v$nodeVersion-win-x64.zip"
            $zipPath = Join-Path $env:TEMP "node-v$nodeVersion-win-x64.zip"
            $extractDir = Join-Path $env:TEMP "node-v$nodeVersion-win-x64-extract"
            Write-Host "  downloading portable Node $nodeVersion (only for REA)..." -ForegroundColor DarkGray
            Invoke-WebRequest -Uri $zipUrl -OutFile $zipPath -UseBasicParsing
            if (Test-Path -LiteralPath $extractDir) { Remove-Item -LiteralPath $extractDir -Recurse -Force }
            Expand-Archive -LiteralPath $zipPath -DestinationPath $extractDir -Force
            $inner = Join-Path $extractDir "node-v$nodeVersion-win-x64"
            New-Item -ItemType Directory -Force -Path $nodeDir | Out-Null
            Get-ChildItem -LiteralPath $inner -Force | ForEach-Object {
                Copy-Item -LiteralPath $_.FullName -Destination $nodeDir -Recurse -Force
            }
            Remove-Item -LiteralPath $zipPath -Force -ErrorAction SilentlyContinue
            Remove-Item -LiteralPath $extractDir -Recurse -Force -ErrorAction SilentlyContinue
        }
        if (-not (Test-Path -LiteralPath $nodeExe)) { throw "portable node.exe was not installed" }
        Write-Ok "portable Node ready at $nodeDir"

        if (-not (Test-Path -LiteralPath $reaEntry)) {
            $npm = Join-Path $nodeDir "npm.cmd"
            Write-Host "  installing rea-agents@7.0.0..." -ForegroundColor DarkGray
            & $npm install -g rea-agents@7.0.0 --prefix $nodeDir 2>&1 | Out-Null
        }
        if (Test-Path -LiteralPath $reaEntry) {
            Write-Ok "rea-agents installed"
            $skillSrc = Join-Path $nodeDir "node_modules\rea-agents\skills\reverse-engineer-anything"
            $skillDst = Join-Path $HomeDir ".agents\skills\reverse-engineer-anything"
            if (Test-Path -LiteralPath $skillSrc) {
                New-Item -ItemType Directory -Force -Path (Split-Path -Parent $skillDst) | Out-Null
                if (Test-Path -LiteralPath $skillDst) { Remove-Item -LiteralPath $skillDst -Recurse -Force }
                Copy-Item -LiteralPath $skillSrc -Destination $skillDst -Recurse -Force
                Write-Ok "REA skill copied to $skillDst"
            }
            else {
                Write-Warn "REA skill folder not found at $skillSrc"
            }
        }
        else {
            Write-Warn "rea-agents did not install (check network/npm). You can rerun later."
        }
    }
    catch {
        Write-Warn "REA install failed: $($_.Exception.Message)"
    }
}

# ---------------------------------------------------------------- 7. Hex (voice)
Write-Step "Checking Hex (offline dictation for the microphone button)"
$hexDir = Join-Path $env:APPDATA "hex"
if (Test-Path -LiteralPath $hexDir) {
    Write-Ok "Hex found at $hexDir"
}
else {
    Write-Warn "Hex is not installed. Download it from https://anoma.ly/hex/windows and download one English speech model in Hex settings."
}

# ---------------------------------------------------------------- 8. tunnel (optional)
if ($Tunnel -eq "tunnel") {
    Write-Step "Installing the optional lingling tunnel scripts"
    New-Item -ItemType Directory -Force -Path $BinDir | Out-Null
    Copy-Item -Path (Join-Path $Repo "tunnel\scripts\*") -Destination $BinDir -Force
    Write-Ok "tunnel scripts copied to $BinDir"

    $python = $null
    foreach ($name in @("python", "py")) {
        $cmd = Get-Command $name -ErrorAction SilentlyContinue
        if ($cmd) { $python = $cmd.Source; break }
    }
    if (-not $python) {
        Write-Warn "Python 3 was not found. Install Python 3.11 from https://www.python.org/downloads/ and rerun with -Tunnel tunnel."
    }
    else {
        $hasLingling = $false
        try {
            & $python -c "import lingling" 2>$null
            $hasLingling = ($LASTEXITCODE -eq 0)
        }
        catch { $hasLingling = $false }
        if (-not $hasLingling) {
            Write-Host "  installing lingling==2.2.0.post1..." -ForegroundColor DarkGray
            & $python -m pip install "lingling==2.2.0.post1" 2>&1 | Out-Null
            & $python -c "import lingling" 2>$null
            $hasLingling = ($LASTEXITCODE -eq 0)
        }
        if ($hasLingling) {
            Write-Ok "lingling is installed"
            try {
                & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $BinDir "lingling-patch.ps1")
            }
            catch { Write-Warn "lingling patches failed: $($_.Exception.Message)" }
        }
        else {
            Write-Warn "lingling could not be installed with pip. Install it manually: python -m pip install lingling==2.2.0.post1"
        }
    }

    $wireguard = "C:\Program Files\WireGuard\wireguard.exe"
    if (Test-Path -LiteralPath $wireguard) {
        Write-Ok "WireGuard is installed"
    }
    else {
        Write-Warn "WireGuard is not installed. Install WireGuard for Windows from https://www.wireguard.com/install/ before setting up the tunnel."
    }

    if ($WgConf -and $TunnelPrefix) {
        $linglingExe = Join-Path (Split-Path -Parent $python) "Scripts\lingling.exe"
        if (-not (Test-Path -LiteralPath $linglingExe)) {
            $found = Get-Command lingling -ErrorAction SilentlyContinue
            if ($found) { $linglingExe = $found.Source }
        }
        if (Test-Path -LiteralPath $linglingExe) {
            Write-Host "  running lingling setup (click YES on the Windows admin prompt)..." -ForegroundColor DarkGray
            try {
                $proc = Start-Process -FilePath $linglingExe -ArgumentList @("setup", "--config", "`"$WgConf`"", "--prefix", "`"$TunnelPrefix`"", "--yes") -Verb RunAs -Wait -PassThru
                if ($proc.ExitCode -eq 0) {
                    Write-Ok "lingling tunnel service installed"
                    & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $BinDir "lingling-patch.ps1")
                }
                else { Write-Warn "lingling setup exited with code $($proc.ExitCode). See tunnel/README.md." }
            }
            catch { Write-Warn "lingling setup did not run: $($_.Exception.Message). Open an elevated PowerShell and follow tunnel/README.md." }
        }
        else { Write-Warn "lingling.exe not found. Follow tunnel/README.md after installing lingling." }
    }
    else {
        Write-Warn "No -WgConf / -TunnelPrefix was given. After installing WireGuard, create a Route64 tunnel and follow tunnel/README.md to register your .conf and /56 prefix."
    }

    # Desktop shortcut for launching through the tunnel.
    try {
        $shortcutPath = Join-Path ([Environment]::GetFolderPath("Desktop")) "OpenCode (Tunnel).lnk"
        $shell = New-Object -ComObject WScript.Shell
        $lnk = $shell.CreateShortcut($shortcutPath)
        $lnk.TargetPath = Join-Path $BinDir "opencode-tunnel.cmd"
        $lnk.WorkingDirectory = $BinDir
        $lnk.Save()
        Write-Ok "desktop shortcut: $shortcutPath"
    }
    catch { Write-Warn "Could not create the tunnel shortcut: $($_.Exception.Message)" }
}
else {
    Write-Step "Tunnel not selected (launch OpenCode normally, without a tunnel)"
}

# ---------------------------------------------------------------- 9. done
Write-Step "Finished"
Write-Host "Next:" -ForegroundColor Cyan
Write-Host "  1. Close and reopen OpenCode so the config and plugins load."
if (-not $haveNvidia) { Write-Host "  2. Run scripts\login-nvidia.cmd (or add Nvidia in the app) and paste your NVIDIA key there." }
if (-not ($haveOneAi -and $haveOpenRouter)) { Write-Host "  2b. Run scripts\set-keys.ps1 to save any missing API keys, then reopen OpenCode." }
if (-not (Test-Path -LiteralPath $hexDir)) { Write-Host "  3. Install Hex from https://anoma.ly/hex/windows for the microphone button." }
if ($Tunnel -eq "tunnel") { Write-Host "  4. Launch with the 'OpenCode (Tunnel)' desktop shortcut. Check with: opencode-tunnel -Check" }
Write-Host ""
