# Optional tunnel (lingling + WireGuard)

The tunnel is **optional**. Without it, OpenCode connects to providers directly. With it, OpenCode sends traffic through a local Route64 WireGuard tunnel managed by `lingling`, which rotates IPv6 lanes when a free limit is reached.

Both setups include every plugin and feature. This folder only changes the network path.

> **Never commit your WireGuard `.conf` or lingling profile.** They contain private keys. This repo does not include them.

## What is in `scripts/`

| File | Purpose |
| --- | --- |
| `lingling-daemon.py` | Keeps the WireGuard tunnel and a lane-rotating proxy alive on a fixed port (`47831`) so the desktop app does not lose the proxy when lingling's window closes. Watches the OpenCode database for free-limit errors. |
| `opencode-tunnel.ps1` / `.cmd` | Starts the daemon (elevated) and launches OpenCode with the proxy environment. `-Check` shows status, `-Restart` reloads the daemon, `-Alt` uses a second lingling instance. |
| `start-app-tunnel.ps1` / `.cmd` | Older experimental launcher: uses lingling's own proxy port and requires lingling's window to stay open. Prefer `opencode-tunnel`. |
| `lingling-patch.ps1` / `.cmd` | Re-applies all local patches after `lingling update` / reinstall. Safe to run repeatedly. |
| `lingling-ipv4-patch.py` | Adds an IPv4 fallback so IPv4-only APIs (NVIDIA, One AI) work through the IPv6 tunnel. |
| `lingling-share-patch.py` | Stops lingling from tearing down a tunnel the daemon is sharing. |
| `lingling-adopt-patch.py` | Lets lingling adopt a tunnel that is already up instead of restarting it and re-adding 256 lanes. |
| `lingling-update.cmd` | `pip install --upgrade lingling`, then re-applies the patches. |
| `lingling2-setup.ps1` | Optional second independent tunnel (separate service, data folder and port `47832`). |

## Requirements

- Windows 10/11.
- **WireGuard for Windows**: <https://www.wireguard.com/install/>
- **Python 3.11+** on PATH (with `pip`).
- A **Route64** account with a WireGuard tunnel: download its `.conf` and note the routed `/56` prefix (Route64 → *List IP subnets*, for example `2a11:6c7:1106:cc00::/56`).
- OpenCode Desktop 2.4.x.

## Install

From the repo root:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\install.ps1 -Tunnel tunnel
```

This copies the scripts to `%LOCALAPPDATA%\bin\`, installs `lingling==2.2.0.post1` if missing, applies the patches, and creates an **OpenCode (Tunnel)** desktop shortcut.

If you also pass your tunnel file and prefix, the installer registers the tunnel for you (Windows admin prompt):

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\install.ps1 -Tunnel tunnel `
  -WgConf "C:\Users\YOU\Desktop\wg.conf" `
  -TunnelPrefix "2a11:6c7:1106:cc00::/56"
```

### Register the tunnel manually

If you skipped `-WgConf`/`-TunnelPrefix`, run this once in an **elevated** PowerShell (replace the paths and prefix):

```powershell
lingling setup --config "C:\Users\YOU\Desktop\wg.conf" --prefix "2a11:6c7:1106:cc00::/56" --yes
```

Then apply the patches:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\bin\lingling-patch.ps1"
```

The setup creates the WireGuard service `WireGuardTunnel$lingling`. Re-adding the 256 lane addresses can take 3–5 minutes; allow up to 10 minutes on the first launch.

## Launch

1. Quit OpenCode completely (all windows and the tray icon).
2. Double-click **OpenCode (Tunnel)** on the desktop (or run `opencode-tunnel`).
3. Click **Yes** on the Windows admin prompt if one appears.
4. The launcher waits for the daemon on `127.0.0.1:47831`, then starts OpenCode with `HTTPS_PROXY` / `HTTP_PROXY` set and with NVIDIA, One AI and GitHub/Copilot hosts in `NO_PROXY`.

Check status any time:

```powershell
opencode-tunnel -Check
```

It prints the WireGuard service state, daemon port, current lane, daemon log tail and recent traffic.

## How lane rotation works

`lingling-daemon.py` watches `%USERPROFILE%\.local\share\opencode\opencode.db` for free-limit errors. When a lane runs dry it switches to a new lane and clears the failed message's lane pin so a retry can succeed. Rotation is intentionally faster than lingling's defaults (`LINGLING_WATCH_GATE=30`, `LINGLING_WATCH_GATES=50`, `LINGLING_WATCH_FLOOR=2`).

## Logs

| Log | Path |
| --- | --- |
| Daemon | `%TEMP%\lingling-data\daemon.log` |
| Traffic | `%TEMP%\lingling-data\route.log` |
| Lanes | `%TEMP%\lingling-data\tunnel.log` |
| State | `%TEMP%\lingling-data\daemon.json` |

## Repair

| Symptom | Fix |
| --- | --- |
| `no lingling profile -- run: lingling setup` | The saved profile was deleted. Re-run `lingling setup` with your `.conf` and prefix, then `lingling-patch.cmd`. |
| Tunnel service missing | Run `lingling setup ... --yes` in an elevated PowerShell. |
| `getaddrinfo failed` for NVIDIA/One AI | Run `lingling-patch.cmd`; it applies the IPv4 fallback. |
| `The object already exists` for every lane | Run `lingling-patch.cmd`; it applies the adopt patch. |
| Tunnel dies when lingling's window closes | Run `lingling-patch.cmd`; it applies the shared-tunnel patch. |
| App has no network after a tunnel restart | Quit the app, run `opencode-tunnel -Restart`, then launch again. |
| Everything is stuck | Quit the app and launch **without** the tunnel shortcut; the normal shortcut does not use the proxy. |

## Second tunnel (optional)

`lingling2-setup.ps1` installs a completely separate tunnel (`lingling2`, service `WireGuardTunnel$lingling2`, port `47832`). Create a **new** tunnel in Route64 (do not reuse the first `.conf`), then:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\bin\lingling2-setup.ps1" `
  -Config "C:\Users\YOU\Downloads\wg2.conf" `
  -Prefix "2a11:xxxx:xxxx:xxxx::/56"
opencode-tunnel -Alt
```

## After a lingling update

```powershell
lingling-update
```

or manually:

```powershell
python -m pip install --upgrade lingling
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\bin\lingling-patch.ps1"
```

Updates overwrite `proxy.py` and `tunnel.py`, so the patches must be re-applied every time.
