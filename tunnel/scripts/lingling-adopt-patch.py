"""Apply the "adopt a live tunnel" patch to lingling's tunnel.py.

Failures this fixes, seen whenever `lingling` is started while
lingling-daemon.py already has the tunnel up:

1. Tunnel.start() always restarts the WireGuard service. With the desktop app
   running through the daemon, that drops the app's connection for minutes.

2. The elevated guard then runs start_service(), and `sc start` fails with
   "An instance of the service is already running." lingling reports that as
   "service start failed" and never opens.

3. add_lanes() blindly re-adds all 256 /64 lane addresses. Every one already
   exists, netsh exits non-zero, and the error text is printed line by line.

After this patch:
   start() adopts the running service while a daemon holds the `shared-tunnel`
   marker, start_service() treats "already running" as success, and add_lanes()
   treats "already exists" as success.

Anchors are written for lingling 2.2.0.post1 (store.read_json / _sc helpers).
Idempotent: run it after every `lingling update` / reinstall.
"""

import sys
from pathlib import Path

ADOPT_OLD = '''    def start(self) -> None:
        """Start the guard and wait until the tunnel reports ready."""
        data = store.read_json(self.status, {})
'''

ADOPT_NEW = '''    def start(self) -> None:
        """Start the guard and wait until the tunnel reports ready."""
        # A daemon already owns this tunnel (see shared()). Restarting the
        # service here would drop every other front end for minutes and, on a
        # second start, flood "The object already exists." for all 256 lanes.
        if shared(self.folder) and service_state(self.service) == RUNNING:
            write_status(self.status, READY, "shared")
            return

        data = store.read_json(self.status, {})
'''

SERVICE_OLD = '''def start_service(service: str) -> None:
    """Start the tunnel service and let its addresses settle."""
    result = _sc("start", service)

    if result.returncode != 0:
        raise RuntimeError(result.stderr.strip() or "service start failed")
'''

SERVICE_NEW = '''def start_service(service: str) -> None:
    """Start the tunnel service and let its addresses settle."""
    # A shared daemon may already own the service; `sc start` then fails with
    # "An instance of the service is already running." Treat that as success
    # so a second front end can attach instead of reporting "service start
    # failed" and closing.
    if service_state(service) == RUNNING:
        return

    result = _sc("start", service)

    if result.returncode != 0:
        if service_state(service) == RUNNING:
            return
        raise RuntimeError(result.stderr.strip() or "service start failed")
'''

LANES_OLD = '''    if result.returncode != 0:
        text = (result.stdout + result.stderr).strip()
        raise RuntimeError(text or "could not assign lane addresses")
'''

LANES_NEW = '''    if result.returncode != 0:
        text = (result.stdout + result.stderr).strip()
        # A lane that is already assigned is harmless; netsh reports it as
        # "The object already exists." and still returns a non-zero code. Only
        # fail when something else went wrong too, otherwise a tunnel that is
        # already up can never be reused by a second front end.
        leftover = [
            line.strip()
            for line in text.splitlines()
            if line.strip() and "already exists" not in line.lower()
        ]
        if leftover:
            raise RuntimeError(text or "could not assign lane addresses")
        log_line(log, "lanes already assigned; continuing")
'''

PATCHES = [
    (ADOPT_OLD, ADOPT_NEW, "Tunnel.start adopt"),
    (SERVICE_OLD, SERVICE_NEW, "start_service tolerate running"),
    (LANES_OLD, LANES_NEW, "add_lanes tolerate existing"),
]

MARKERS = [
    ("shared(self.folder) and service_state", "Tunnel.start adopt"),
    ("A shared daemon may already own the service", "start_service tolerate running"),
    ("lanes already assigned; continuing", "add_lanes tolerate existing"),
]


def main():
    if len(sys.argv) > 1:
        target = Path(sys.argv[1])
    else:
        import lingling

        target = Path(lingling.__file__).parent / "tunnel.py"

    if not target.is_file():
        print("adopt-patch: tunnel.py not found at " + str(target))
        return 1

    text = target.read_text(encoding="utf-8")
    changed = 0

    for marker, label in MARKERS:
        if marker in text:
            print("adopt-patch: " + label + " already applied")

    for old, new, label in PATCHES:
        if old not in text:
            continue
        text = text.replace(old, new, 1)
        changed += 1
        print("adopt-patch: applied " + label)

    if not changed:
        print("adopt-patch: nothing to do (" + str(target) + ")")
        return 0

    target.write_text(text, encoding="utf-8")
    print("adopt-patch: patched " + str(target))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
