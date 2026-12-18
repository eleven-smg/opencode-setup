"""lingling-daemon -- lingling's tunnel and rotating proxy, as a background service.

`lingling` is built to wrap the OpenCode CLI: it spawns its own TUI, opens a
"proof" console, and tears the whole tunnel down when either of those closes.
That is fine for the CLI, but it makes the desktop app unusable -- the proxy
disappears underneath it and every request fails.

This daemon keeps only the useful half (WireGuard tunnel + lane-rotating proxy)
alive on a fixed port, and watches the *desktop app's* database for free-limit
errors so rotation still happens.

    pythonw lingling-daemon.py      run in the background
    python lingling-daemon.py --status
"""

import json
import os
import socket
import subprocess
import sys
import threading
import time
from pathlib import Path

# Rotate promptly when a lane runs dry. lingling's defaults allow one rotation
# per 5 minutes per session and then park for ~14 hours after two failed
# rotations, which looks exactly like "I hit the limit and I'm stuck".
os.environ.setdefault("LINGLING_WATCH_GATE", "30")
os.environ.setdefault("LINGLING_WATCH_GATES", "50")
os.environ.setdefault("LINGLING_WATCH_FLOOR", "2")
# Adding 256 lane addresses one netsh call at a time takes well over the
# default 10s; without this the last lanes are left unassigned and binding
# them fails with WinError 10049.
os.environ.setdefault("LINGLING_SERVICE_TIMEOUT", "600")

from lingling import data_dir, profile, settings, state
from lingling.pool import Pool
from lingling.proxy import Proxy
from lingling.route import _emit, _lane
from lingling.tunnel import Tunnel, add_lanes
from lingling.watch import Actions, Signals, Watcher

PORT = int(os.environ.get("LINGLING_DAEMON_PORT", "47831"))


def _default_db():
    override = os.environ.get("LINGLING_OPENCODE_DB_PATH")
    if override:
        return override
    data_home = os.environ.get("XDG_DATA_HOME")
    if data_home:
        return str(Path(data_home) / "opencode" / "opencode.db")
    return str(Path.home() / ".local" / "share" / "opencode" / "opencode.db")


DB = _default_db()
# Same name lingling's patched tunnel.py looks for: while this file holds a live
# pid, lingling's guard leaves the WireGuard service up when its window closes.
SHARED = "shared-tunnel"


def _mark_shared(folder):
    try:
        (Path(folder) / SHARED).write_text(str(os.getpid()), encoding="utf-8")
    except OSError:
        pass


def _log(folder, text):
    try:
        path = Path(folder) / "daemon.log"
        with path.open("a", encoding="utf-8") as file:
            file.write(time.strftime("%Y-%m-%d %H:%M:%S") + "  " + text + "\n")
    except OSError:
        pass


def _status_path(folder):
    return Path(folder) / "daemon.json"


def _ensure_lanes(folder, data):
    """Re-add every lane address after a tunnel (re)start.

    Windows drops the extra addresses when the WireGuard service stops, so a
    tunnel that comes back up has only its base address. Binding a lane would
    then fail with WinError 10049. lingling's add_lanes now tolerates the
    "already exists" lines, so this is safe to run on every start.
    """
    try:
        add_lanes(data["prefix"], data["service"], str(Path(folder) / "tunnel.log"))
        _log(folder, "lanes ensured for " + data["service"])
    except Exception as exc:
        _log(folder, "lanes: " + str(exc))


def _write_status(folder, port, lane, owned=False):
    item = {
        "pid": os.getpid(),
        "port": port,
        "lane": lane,
        "database": DB,
        "owned": bool(owned),
        "started": time.strftime("%Y-%m-%d %H:%M:%S"),
    }
    try:
        _status_path(folder).write_text(json.dumps(item, indent=2), encoding="utf-8")
    except OSError:
        pass


def _busy():
    """True if another daemon already owns the port."""
    try:
        sock = socket.create_connection(("127.0.0.1", PORT), 1.0)
        sock.close()
        return True
    except OSError:
        return False


def _service_running(name):
    """True if the WireGuard tunnel service is already up (so no UAC needed)."""
    try:
        out = subprocess.run(
            ["sc", "query", name],
            capture_output=True, text=True, timeout=10,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        ).stdout
        return "RUNNING" in out.upper()
    except Exception:
        return False


def _sc_start(name, seconds=20):
    """Start an installed tunnel service. Works without a prompt when elevated."""
    try:
        subprocess.run(
            ["sc", "start", name],
            capture_output=True, text=True, timeout=30,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
    except Exception:
        return False

    deadline = time.time() + seconds
    while time.time() < deadline:
        if _service_running(name):
            return True
        time.sleep(0.5)
    return False


class FixedProxy(Proxy):
    """lingling's proxy, but on a port we choose instead of a random one."""

    def __init__(self, source, port, events=None):
        Proxy.__init__(self, source, events)
        self.fixed = port

    def start(self):
        family = socket.AF_INET6 if ":" in settings.PROXY_HOST else socket.AF_INET
        self.server = socket.socket(family, socket.SOCK_STREAM)
        self.server.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        self.server.bind((settings.PROXY_HOST, self.fixed))
        self.server.listen(settings.PROXY_BACKLOG)
        self.port = self.server.getsockname()[1]
        threading.Thread(target=self._loop, daemon=True).start()


def status():
    folder = data_dir()
    try:
        item = json.loads(_status_path(folder).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        item = {}

    running = _busy()
    print("daemon   : %s:%d (%s)" % ("127.0.0.1", PORT, "up" if running else "down"))
    if item:
        print("pid      : %s" % item.get("pid"))
        print("lane     : %s" % item.get("lane"))
        print("database : %s" % item.get("database"))
        print("started  : %s" % item.get("started"))
    return 0


def main():
    if "--status" in sys.argv:
        return status()

    folder = data_dir()
    data = profile.load(folder)

    if not data:
        _log(folder, "no lingling profile -- run: lingling setup")
        print("no lingling profile -- run: lingling setup")
        return 1

    if _busy():
        _log(folder, "daemon already running on port %d" % PORT)
        return 0

    if not Path(DB).is_file():
        _log(folder, "opencode database not found: " + DB)
        print("opencode database not found: " + DB)
        return 1

    pool = Pool(data["prefix"])
    lane = _lane(folder, pool)
    emit = _emit(folder)
    tunnel = Tunnel(folder, data["service"], data["prefix"])
    owned = {"tunnel": False}
    holder = {}
    stop_event = threading.Event()
    proxy = None
    watcher = None

    try:
        # Adopt a tunnel that is already up instead of restarting it (a restart
        # means an admin prompt). Otherwise bring it up ourselves.
        if _service_running(data["service"]):
            _log(folder, "adopting running tunnel " + data["service"])
        else:
            _log(folder, "starting tunnel " + data["service"])
            tunnel.start()
            owned["tunnel"] = True

        # Tell lingling's guard to leave this tunnel alone when its window closes.
        _mark_shared(folder)
        _ensure_lanes(folder, data)

        proxy = FixedProxy(lane, PORT, emit)
        proxy.start()
        _log(folder, "proxy on 127.0.0.1:%d lane %s" % (PORT, lane))

        def monitor():
            while not stop_event.wait(20):
                if _service_running(data["service"]):
                    continue
                _log(folder, "tunnel went down, restarting")
                if _sc_start(data["service"]):
                    _log(folder, "tunnel restarted with sc start")
                    _mark_shared(folder)
                    _ensure_lanes(folder, data)
                    _write_status(folder, PORT, proxy.lane, False)
                    continue
                try:
                    tunnel.start()
                    owned["tunnel"] = True
                    _mark_shared(folder)
                    _ensure_lanes(folder, data)
                    _write_status(folder, PORT, proxy.lane, True)
                except Exception as exc:
                    _log(folder, "tunnel restart failed: " + str(exc))

        def rotate(old):
            if old != proxy.lane:
                return proxy.lane
            try:
                nxt = _lane(folder, pool)
            except RuntimeError as exc:
                _log(folder, "rotate: " + str(exc))
                return None
            if nxt == old:
                return old
            proxy.switch(nxt)
            state.remember(folder, nxt)
            emit("switch", lane=nxt, note=old)
            _log(folder, "lane %s -> %s" % (old, nxt))
            # A message that already failed on the old lane is still pinned to
            # it. Forget that, or its retry can never rotate again and the app
            # sits on a dead lane forever.
            live = holder.get("watcher")
            if live is not None:
                live.lanes.clear()
                # `walls` is the current name; older builds used `walled`.
                for name in ("walls", "walled"):
                    table = getattr(live, name, None)
                    if table is not None:
                        table.clear()
                live.refused.clear()
            _write_status(folder, PORT, nxt, owned["tunnel"])
            return nxt

        def spend(old):
            state.spend(folder, old)

        def count(old):
            state.count(folder, old)

        def reset():
            # Keep the saved profile and WireGuard config on disk: deleting
            # them forces a full re-setup and leaves the launcher with nothing
            # to start ("no lingling profile"). Only the lane counters reset.
            state.clear(folder)

        saved = state.load(folder)
        signals = Signals(
            switch=str(Path(folder) / settings.SWITCH_NAME),
            recover=str(Path(folder) / settings.RECOVER_NAME),
            reset=str(Path(folder) / settings.RESET_NAME),
        )
        actions = Actions(
            emit=emit,
            rotate=rotate,
            spend=spend,
            count=count,
            reset=reset,
            signals=signals,
        )
        watcher = Watcher(
            Path(folder) / settings.UI_DIR,
            lane,
            actions,
            served=saved.get("served", {}),
        )
        # Watch the desktop app's database, not the one lingling's own TUI used.
        watcher.path = DB
        watcher.start()
        holder["watcher"] = watcher

        state.remember(folder, lane)
        emit("start", lane=lane)
        _write_status(folder, PORT, lane, owned["tunnel"])

        threading.Thread(target=monitor, daemon=True).start()

        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        return 0
    except Exception as exc:
        _log(folder, "fatal: " + str(exc))
        print("fatal: " + str(exc))
        return 1
    finally:
        stop_event.set()
        for item in (watcher, proxy):
            if item is None:
                continue
            try:
                item.stop()
            except Exception:
                pass
        if owned["tunnel"]:
            try:
                tunnel.stop()
            except Exception:
                pass
        try:
            _status_path(folder).unlink()
        except OSError:
            pass


if __name__ == "__main__":
    sys.exit(main())
