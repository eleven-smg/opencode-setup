# set-keys.ps1 - paste API keys into pop-up boxes; saves them where OpenCode expects.
# Run from a PowerShell window:  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\set-keys.ps1
# Leave a box empty to skip that key (an existing key is kept).

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$ConfigDir  = Join-Path $env:USERPROFILE ".config\opencode"
$SecretsDir = Join-Path $ConfigDir ".secrets"
$Utf8NoBom  = New-Object System.Text.UTF8Encoding($false)
New-Item -ItemType Directory -Force -Path $SecretsDir | Out-Null

function Show-KeyBox([string]$Title, [string]$Message) {
    $form = New-Object System.Windows.Forms.Form
    $form.Text = $Title
    $form.StartPosition = "CenterScreen"
    $form.Size = New-Object System.Drawing.Size(560, 190)
    $form.TopMost = $true
    $form.FormBorderStyle = "FixedDialog"
    $form.MaximizeBox = $false
    $form.MinimizeBox = $false

    $label = New-Object System.Windows.Forms.Label
    $label.Text = $Message
    $label.Location = New-Object System.Drawing.Point(14, 12)
    $label.Size = New-Object System.Drawing.Size(520, 44)
    $form.Controls.Add($label)

    $box = New-Object System.Windows.Forms.TextBox
    $box.Location = New-Object System.Drawing.Point(14, 60)
    $box.Size = New-Object System.Drawing.Size(520, 24)
    $box.UseSystemPasswordChar = $true
    $form.Controls.Add($box)

    $ok = New-Object System.Windows.Forms.Button
    $ok.Text = "Save"
    $ok.Location = New-Object System.Drawing.Point(350, 104)
    $ok.DialogResult = [System.Windows.Forms.DialogResult]::OK
    $form.Controls.Add($ok)
    $form.AcceptButton = $ok

    $cancel = New-Object System.Windows.Forms.Button
    $cancel.Text = "Skip"
    $cancel.Location = New-Object System.Drawing.Point(440, 104)
    $cancel.DialogResult = [System.Windows.Forms.DialogResult]::Cancel
    $form.Controls.Add($cancel)
    $form.CancelButton = $cancel

    if ($form.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
        return $box.Text.Trim()
    }
    return ""
}

function Save-Key([string]$Name, [string]$Value) {
    if (-not $Value) { return }
    [System.IO.File]::WriteAllText((Join-Path $SecretsDir $Name), $Value, $Utf8NoBom)
    Write-Host "Saved $Name" -ForegroundColor Green
}

function Find-Cli {
    foreach ($p in @(
        (Join-Path $env:LOCALAPPDATA "Programs\ai.opencode.desktop\resources\opencode-cli.exe"),
        (Join-Path $env:LOCALAPPDATA "opencode\opencode-cli.exe")
    )) {
        if (Test-Path -LiteralPath $p) { return $p }
    }
    $cmd = Get-Command opencode-cli -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    return $null
}

$nvidia = Show-KeyBox "NVIDIA API key" "Paste your NVIDIA API key (starts with nvapi-). Leave empty to skip."
if ($nvidia) {
    $cli = Find-Cli
    $imported = $false
    if ($cli) {
        $tmp = [System.IO.Path]::GetTempFileName()
        try {
            $entry = @{
                id            = "cred_" + ([guid]::NewGuid().ToString("N").Substring(0, 26))
                integrationID = "nvidia"
                label         = "Nvidia"
                active        = $true
                value         = @{ type = "key"; key = $nvidia }
            }
            $json = ConvertTo-Json -InputObject @($entry) -Depth 6
            [System.IO.File]::WriteAllText($tmp, $json, $Utf8NoBom)
            & $cli auth import $tmp --standalone 2>&1 | Out-Null
            $imported = ($LASTEXITCODE -eq 0)
        }
        catch { $imported = $false }
        finally { Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue }
    }
    if ($imported) {
        Write-Host "Saved NVIDIA credential" -ForegroundColor Green
    }
    else {
        [System.IO.File]::WriteAllText((Join-Path $SecretsDir "nvidia-key"), $nvidia, $Utf8NoBom)
        Write-Host "Could not import the NVIDIA credential automatically. Saved the key to .secrets\nvidia-key;" -ForegroundColor Yellow
        Write-Host "run scripts\login-nvidia.cmd and paste it there, or add Nvidia in the OpenCode app." -ForegroundColor Yellow
    }
}

$oneai = Show-KeyBox "One AI API Key" "Paste your One AI API Key. Leave empty to skip."
if ($oneai) {
    Save-Key "oneai-key" $oneai
    [Environment]::SetEnvironmentVariable("ONEAIAPIKEY_API_KEY", $oneai, "User")
    Write-Host "Set ONEAIAPIKEY_API_KEY for your user" -ForegroundColor Green
}

$openrouter = Show-KeyBox "OpenRouter key" "Paste your OpenRouter API key (optional; only for openrouter/openrouter/free). Leave empty to skip."
if ($openrouter) { Save-Key "openrouter-key" $openrouter }

$agentrouter = Show-KeyBox "AgentRouter key" "Paste your AgentRouter API key (optional; only for the coder profile). Leave empty to skip."
if ($agentrouter) { Save-Key "agentrouter-key" $agentrouter }

Write-Host ""
Write-Host "Done. Close and reopen OpenCode to pick up new keys." -ForegroundColor Cyan
