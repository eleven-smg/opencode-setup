# Shows which Hex dictation model is active when Ctrl+Alt+M switches it.
# Watches Hex's settings.json (transcription.model) and shows:
#   - a brief top-center banner naming the model, and
#   - a tray icon whose tooltip names the active model.
# Runs hidden; right-click the tray icon to exit.

$ErrorActionPreference = 'Stop'

$settingsPath = Join-Path $env:APPDATA 'hex\settings.json'
$stateDir = Join-Path $env:LOCALAPPDATA 'HexVoiceIndicator'
$logPath = Join-Path $stateDir 'events.log'
$errorLog = Join-Path $stateDir 'error.log'
New-Item -ItemType Directory -Force -Path $stateDir | Out-Null

$createdNew = $false
$mutex = New-Object System.Threading.Mutex($true, 'Local\HexVoiceIndicator', [ref]$createdNew)
if (-not $createdNew) { exit 0 }

$script:running = $true
$script:currentId = $null
$script:tray = $null

function Get-ModelInfo([string]$id) {
    switch ($id) {
        'nemotron_3_5_asr' { return @{ Name = 'Nemotron 3.5 ASR'; R = 16; G = 185; B = 129 } }
        'parakeet_unified_en' { return @{ Name = 'Parakeet Unified English'; R = 56; G = 189; B = 248 } }
        default { return @{ Name = $id; R = 100; G = 116; B = 139 } }
    }
}

function Read-ActiveModel {
    for ($attempt = 0; $attempt -lt 3; $attempt++) {
        try {
            $stream = [System.IO.File]::Open($settingsPath, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
            try {
                $reader = New-Object System.IO.StreamReader($stream)
                $raw = $reader.ReadToEnd()
                $reader.Close()
            } finally {
                $stream.Close()
            }
            $json = $raw | ConvertFrom-Json
            if ($json.transcription -and $json.transcription.model) { return [string]$json.transcription.model }
            $prop = $json.PSObject.Properties['transcription.model']
            if ($prop -and $prop.Value) { return [string]$prop.Value }
            return $null
        } catch {
            Start-Sleep -Milliseconds 90
        }
    }
    return $null
}

function Update-Display([string]$id, [bool]$announce) {
    $info = Get-ModelInfo $id
    if (-not $script:tray) { return }
    $tip = "Hex voice: $($info.Name)"
    if ($tip.Length -gt 63) { $tip = $tip.Substring(0, 63) }
    $script:tray.Text = $tip
    if ($announce) {
        $script:tray.BalloonTipTitle = 'Hex voice model'
        $script:tray.BalloonTipText = "$($info.Name) is active"
        $script:tray.ShowBalloonTip(2500)
        [HexModelToastHost]::ShowToast("Hex voice model: $($info.Name)", $info.R, $info.G, $info.B)
        $line = "{0} model={1} name={2}" -f (Get-Date).ToString('o'), $id, $info.Name
        [System.IO.File]::AppendAllText($logPath, $line + [Environment]::NewLine)
    }
}

try {
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type -AssemblyName System.Drawing

    Add-Type -ReferencedAssemblies @('System.Windows.Forms', 'System.Drawing') -TypeDefinition @'
using System;
using System.Drawing;
using System.Windows.Forms;

public class HexModelToast : Form
{
    private readonly Label label;
    private readonly Timer timer;

    public HexModelToast()
    {
        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        TopMost = true;
        StartPosition = FormStartPosition.Manual;
        AutoScaleMode = AutoScaleMode.Dpi;
        ClientSize = new Size(560, 68);
        Padding = new Padding(3);
        BackColor = Color.FromArgb(16, 185, 129);

        label = new Label();
        label.Dock = DockStyle.Fill;
        label.TextAlign = ContentAlignment.MiddleCenter;
        label.ForeColor = Color.White;
        label.BackColor = Color.FromArgb(17, 24, 39);
        label.Font = new Font("Segoe UI", 14.5f, FontStyle.Bold);
        Controls.Add(label);

        timer = new Timer();
        timer.Interval = 3500;
        timer.Tick += delegate { timer.Stop(); Hide(); };
    }

    protected override bool ShowWithoutActivation { get { return true; } }

    protected override CreateParams CreateParams
    {
        get
        {
            CreateParams cp = base.CreateParams;
            cp.ExStyle |= 0x08000000; // WS_EX_NOACTIVATE
            cp.ExStyle |= 0x00000080; // WS_EX_TOOLWINDOW
            return cp;
        }
    }

    public void ShowToast(string text, Color accent)
    {
        label.Text = text;
        BackColor = accent;
        Rectangle wa = Screen.PrimaryScreen.WorkingArea;
        Location = new Point(wa.Left + (wa.Width - Width) / 2, wa.Top + 18);
        timer.Stop();
        if (!Visible) Show(); else BringToFront();
        TopMost = true;
        timer.Start();
    }
}

public static class HexModelToastHost
{
    private static HexModelToast form;

    public static void ShowToast(string text, int r, int g, int b)
    {
        if (form == null || form.IsDisposed) form = new HexModelToast();
        form.ShowToast(text, Color.FromArgb(r, g, b));
    }

    public static void HideToast()
    {
        if (form != null && !form.IsDisposed) form.Hide();
    }
}
'@

    $tray = New-Object System.Windows.Forms.NotifyIcon
    $tray.Icon = [System.Drawing.SystemIcons]::Information
    $script:tray = $tray

    $menu = New-Object System.Windows.Forms.ContextMenuStrip
    $showItem = New-Object System.Windows.Forms.ToolStripMenuItem('Show active Hex voice model')
    $exitItem = New-Object System.Windows.Forms.ToolStripMenuItem('Exit')
    [void]$menu.Items.Add($showItem)
    [void]$menu.Items.Add($exitItem)
    $tray.ContextMenuStrip = $menu

    $showItem.Add_Click({
        if ($script:currentId) { Update-Display $script:currentId $true }
    })
    $exitItem.Add_Click({ $script:running = $false })
    $tray.Add_MouseClick({
        param($sender, $e)
        if ($e.Button -eq [System.Windows.Forms.MouseButtons]::Left -and $script:currentId) {
            Update-Display $script:currentId $true
        }
    })

    $initial = Read-ActiveModel
    if ($initial) {
        $script:currentId = $initial
        Update-Display $initial $false
    } else {
        $tray.Text = 'Hex voice model: waiting for Hex'
    }
    $tray.Visible = $true

    $line = "{0} started model={1}" -f (Get-Date).ToString('o'), $script:currentId
    [System.IO.File]::AppendAllText($logPath, $line + [Environment]::NewLine)

    $lastPoll = [DateTime]::UtcNow
    while ($script:running) {
        [System.Windows.Forms.Application]::DoEvents()
        Start-Sleep -Milliseconds 110
        if (([DateTime]::UtcNow - $lastPoll).TotalMilliseconds -ge 350) {
            $lastPoll = [DateTime]::UtcNow
            $id = Read-ActiveModel
            if ($id -and $id -ne $script:currentId) {
                $script:currentId = $id
                Update-Display $id $true
            }
        }
    }
} catch {
    try {
        $msg = "{0} ERROR {1}" -f (Get-Date).ToString('o'), $_.Exception.Message
        [System.IO.File]::AppendAllText($errorLog, $msg + [Environment]::NewLine)
    } catch { }
} finally {
    try { [HexModelToastHost]::HideToast() } catch { }
    try { if ($script:tray) { $script:tray.Visible = $false; $script:tray.Dispose() } } catch { }
    try { $mutex.ReleaseMutex() } catch { }
    try { $mutex.Dispose() } catch { }
}
