"""Opt-in Windows DPAPI storage. Never receive an API key via command-line arguments."""
from __future__ import annotations

import ctypes as ct
from hashlib import sha256
import os
from pathlib import Path
import sys
from tempfile import NamedTemporaryFile


class Blob(ct.Structure):
    _fields_ = [("size", ct.c_uint32), ("ptr", ct.c_void_p)]


def _convert(data: bytes, context: bytes, *, protect: bool) -> bytes:
    """DPAPI uses the current Windows identity. The API endpoint is additional entropy."""
    if sys.platform != "win32":
        raise ValueError("Windows account storage is only available on Windows.")
    native = ct.WinDLL("crypt32", use_last_error=True)
    free = ct.WinDLL("kernel32").LocalFree
    free.argtypes, free.restype = [ct.c_void_p], ct.c_void_p
    convert = native.CryptProtectData if protect else native.CryptUnprotectData
    pointer = ct.POINTER(Blob)
    convert.argtypes = [pointer, ct.c_void_p, pointer, ct.c_void_p, ct.c_void_p, ct.c_uint32, pointer]
    convert.restype = ct.c_int
    source, scope = ct.create_string_buffer(data), ct.create_string_buffer(context)
    value = Blob(len(data), ct.addressof(source))
    entropy = Blob(len(context), ct.addressof(scope))
    result = Blob()
    try:
        # CRYPTPROTECT_UI_FORBIDDEN only. Never use CRYPTPROTECT_LOCAL_MACHINE.
        if not convert(ct.byref(value), None, ct.byref(entropy), None, None, 1, ct.byref(result)):
            raise ValueError("Windows could not access this credential for the current account and endpoint.")
        return ct.string_at(result.ptr, result.size)
    finally:
        ct.memset(value.ptr, 0, value.size)
        if result.ptr:
            ct.memset(result.ptr, 0, result.size)
            free(result.ptr)


def _slot(base_url: str) -> tuple[Path, bytes]:
    if not base_url.startswith("https://"):
        raise ValueError("Stored credentials require an HTTPS endpoint.")
    root = os.environ.get("LOCALAPPDATA")
    if not root or not Path(root).is_absolute() or sys.platform != "win32":
        raise ValueError("A Windows user profile is required for account storage.")
    scope = ("Aide.API.v1:" + base_url.rstrip("/")).encode("utf-8")
    return Path(root) / "Aide" / "Credentials" / (sha256(scope).hexdigest() + ".dpapi"), scope


def load_key(base_url: str) -> str:
    path, scope = _slot(base_url)
    try:
        key = _convert(path.read_bytes(), scope, protect=False).decode("ascii")
    except (OSError, UnicodeError):
        raise ValueError("No usable Aide key for this Windows account and endpoint. Run windows_key.py save.") from None
    if not key or any(not 33 <= ord(c) <= 126 for c in key):
        raise ValueError("Invalid stored credential.")
    return key


def save_key(base_url: str, key: str, *, replace: bool = False):
    path, scope = _slot(base_url)
    if not key or any(not 33 <= ord(c) <= 126 for c in key):
        raise ValueError("Invalid credential.")
    if path.exists() and not replace:
        raise ValueError("A key exists. Use --replace only when intentionally rotating it.")
    sealed = _convert(key.encode("ascii"), scope, protect=True)
    if _convert(sealed, scope, protect=False) != key.encode("ascii"):
        raise ValueError("Unable to verify Windows account protection.")
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=path.parent, delete=False) as file:
        temp = Path(file.name)
        file.write(sealed)
    try:
        if replace:
            os.replace(temp, path)
        else:
            temp.rename(path)  # Windows rename refuses an existing destination.
    finally:
        temp.unlink(missing_ok=True)
    if load_key(base_url) != key:
        raise ValueError("Windows credential readback failed.")


def main():
    import argparse
    from assistant import read_key, target_from
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("save", "check"))
    parser.add_argument("--endpoint", required=True, help="Exact HTTPS API base URL, including path")
    parser.add_argument("--replace", action="store_true", help="Replace an existing key on purpose")
    args = parser.parse_args()
    args.model = "account-storage"
    try:
        base = target_from(args).base_url
        path, _ = _slot(base)
        if args.action == "save":
            if path.exists() and not args.replace:
                raise ValueError("A key exists. Use --replace only when intentionally rotating it.")
            save_key(base, read_key(True), replace=args.replace)
        else:
            load_key(base)
        print("Aide: current Windows account credential verified.")
    except (ValueError, OSError) as error:
        parser.error(str(error) if isinstance(error, ValueError) else "Windows account storage failed.")


if __name__ == "__main__":
    main()
