"""Re-apply the IPv4 fallback in lingling's proxy after an update/reinstall.

lingling's proxy binds every connection to an IPv6 lane. IPv4-only APIs such as
NVIDIA's and most gateways then fail with "getaddrinfo failed". This patch keeps
the IPv6 lane path but adds a plain IPv4 fallback when the host has no IPv6.

    python lingling-ipv4-patch.py [proxy.py]

Safe to run any number of times.
"""

import sys
from pathlib import Path

def _default_target() -> Path:
    import lingling

    return Path(lingling.__file__).parent / "proxy.py"


DEFAULT = _default_target()
MARK = "IPv4-only"

METHOD = '''    @staticmethod
    def _connect(host: str, port: int, lane: str):
        """Open one TCP connection bound to lane, falling back to IPv4."""
        try:
            infos = socket.getaddrinfo(
                host, port, socket.AF_INET6, socket.SOCK_STREAM
            )
        except socket.gaierror:
            infos = []

        fault = None

        for family, kind, proto, _, addr in infos:
            if family != socket.AF_INET6:
                continue

            sock = socket.socket(family, kind, proto)

            try:
                sock.bind((lane, 0))
                sock.connect(addr)
                return sock
            except OSError as exc:
                fault = exc
                sock.close()

        # No usable IPv6 address (or every IPv6 attempt failed): the host is
        # IPv4-only. Connect over IPv4 without a lane binding. WireGuard only
        # routes IPv6, so this uses the normal network and still works; without
        # it every IPv4-only API (NVIDIA, most gateways) is reset.
        try:
            infos4 = socket.getaddrinfo(
                host, port, socket.AF_INET, socket.SOCK_STREAM
            )
        except socket.gaierror:
            infos4 = []

        for family, kind, proto, _, addr in infos4:
            sock = socket.socket(family, kind, proto)

            try:
                sock.connect(addr)
                return sock
            except OSError as exc:
                fault = exc
                sock.close()

        if fault:
            raise fault

        raise OSError(NO_IPV6)
'''


def patch(path: Path) -> bool:
    text = path.read_text(encoding="utf-8")

    if MARK in text:
        print("lingling-ipv4: IPv4 fallback already present")
        return True

    start = text.find("    @staticmethod\n    def _connect(")
    if start < 0:
        print("lingling-ipv4: WARNING _connect not found in", path)
        return False

    nxt = text.find("\n    @staticmethod", start + 10)
    if nxt < 0:
        nxt = text.find("\n    def ", start + 10)
    if nxt < 0:
        print("lingling-ipv4: WARNING end of _connect not found in", path)
        return False

    path.write_text(text[:start] + METHOD + text[nxt:], encoding="utf-8")
    print("lingling-ipv4: applied IPv4 fallback to", path)
    return True


if __name__ == "__main__":
    target = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT
    if not target.is_file():
        print("lingling-ipv4: no such file:", target)
        sys.exit(1)
    sys.exit(0 if patch(target) else 1)
