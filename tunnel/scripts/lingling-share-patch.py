"""Apply the "shared tunnel" patch to lingling's tunnel.py.

lingling's elevated tunnel guard always stops the WireGuard service when its
parent exits:

    finally:
        stop_service(service)

That is correct for a single CLI session, but it pulls the tunnel out from
under anything else that is using it -- most importantly the desktop app running
through lingling-daemon.py. The daemon drops a `shared-tunnel` file holding its
pid; while that pid is alive, teardown is skipped so both can coexist.

Anchors are written for lingling 2.2.0.post1 (store.read_json / _sc helpers).
Idempotent: run it after every `lingling update` / reinstall.
"""

import sys
from pathlib import Path

HELPERS = '''
# A lingling daemon can keep this tunnel alive on purpose (so a second front end
# such as the desktop app keeps working after lingling's window closes). While
# that daemon is running it drops this file with its pid; teardown is skipped.
SHARED = "shared-tunnel"


def _alive(pid):
    # PROCESS_QUERY_LIMITED_INFORMATION works across integrity levels, and the
    # exit code tells a live process apart from one that merely has a handle
    # left open somewhere.
    handle = ctypes.windll.kernel32.OpenProcess(0x1000, False, int(pid))
    if not handle:
        return False
    try:
        code = ctypes.c_ulong(0)
        if not ctypes.windll.kernel32.GetExitCodeProcess(handle, ctypes.byref(code)):
            return False
        return code.value == 259
    finally:
        ctypes.windll.kernel32.CloseHandle(handle)


def shared(folder):
    try:
        pid = int((Path(folder) / SHARED).read_text(encoding="utf-8").strip() or 0)
    except (OSError, ValueError):
        return False
    return _alive(pid)
'''

REPLACEMENTS = [
    (
        "import os\nimport shutil\n",
        "import ctypes\nimport os\nimport shutil\n",
        "import ctypes",
    ),
    (
        "from . import net, settings, store, term, win32\n",
        "from . import data_dir, net, settings, store, term, win32\n",
        "import data_dir",
    ),
    (
        "PREFIX = settings.SERVICE_PREFIX\nNO_WINDOW = settings.NO_WINDOW\n",
        "PREFIX = settings.SERVICE_PREFIX\nNO_WINDOW = settings.NO_WINDOW\n" + HELPERS,
        "helper block",
    ),
    (
        '    def stop(self) -> None:\n'
        '        """Ask the guard to stop and wait a bounded time for it."""\n',
        '    def stop(self) -> None:\n'
        '        """Ask the guard to stop and wait a bounded time for it."""\n'
        "        if shared(self.folder):\n"
        "            return\n",
        "Tunnel.stop",
    ),
    (
        'def stop_service(service: str) -> None:\n'
        '    """Stop the tunnel service and wait for Windows to agree."""\n',
        'def stop_service(service: str) -> None:\n'
        '    """Stop the tunnel service and wait for Windows to agree."""\n'
        "    if shared(data_dir()):\n"
        "        return\n",
        "stop_service",
    ),
]


def main():
    if len(sys.argv) > 1:
        target = Path(sys.argv[1])
    else:
        import lingling

        target = Path(lingling.__file__).parent / "tunnel.py"

    if not target.is_file():
        print("share-patch: tunnel.py not found at " + str(target))
        return 1

    text = target.read_text(encoding="utf-8")

    if "SHARED = \"shared-tunnel\"" in text:
        print("share-patch: already applied (" + str(target) + ")")
        return 0

    for old, new, label in REPLACEMENTS:
        if old not in text:
            print("share-patch: anchor missing for " + label + " in " + str(target))
            return 1
        text = text.replace(old, new, 1)

    target.write_text(text, encoding="utf-8")
    print("share-patch: patched " + str(target))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
