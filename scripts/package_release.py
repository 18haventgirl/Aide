"""Build a deterministic, source-allowlisted Aide core bundle after npm run build."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import subprocess
import sys
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "ui/dist"
VERSION = json.loads((ROOT / "ui/package.json").read_text("utf-8"))["version"]
NAME = "Aide-" + VERSION
OUTPUT = ROOT / "output" / (NAME + ".zip")
SOURCE = re.compile(
    r"backend/(?:api|core/auth_core|core/database_core|medical_parser|service|service/models|service/services)"
    r"/[a-z_][a-z0-9_]*\.py"
)
SKIP = {"simple_test.py", "test_db.py", "init_db.py", "websocket_api.py"}
ASSETS = re.compile(r"assets/[a-zA-Z0-9._-]+-[a-zA-Z0-9_-]{8,}\.(?:js|mjs|css)")
PDFJS = re.compile(r"pdfjs/(?:cmaps|iccs|standard_fonts|wasm)/(?:LICENSE[A-Z_0-9]*|[\w.-]+\.(?:bcmap|ttf|icc|pfb|wasm|js))")


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def notices() -> bytes:
    """Bundle local license files for the UI's installed non-dev packages."""
    ui = ROOT / "ui"
    packages = json.loads((ui / "package-lock.json").read_text("utf-8"))["packages"]
    parts = ["Aide UI | Third-party notices\nPDF.js font, CMap and WASM notices accompany those assets.\n"]
    for name, pkg in sorted(packages.items()):
        if not name or pkg.get("dev") or pkg.get("link"):
            continue
        directory = (ui / name).resolve()
        if not directory.is_relative_to((ui / "node_modules").resolve()) or not directory.is_dir():
            continue
        parts.append(f"\n---- {name.split('node_modules/')[-1]} {pkg['version']} ({pkg.get('license', '')}) ----\n")
        for path in sorted(directory.iterdir()):
            if re.fullmatch(r"(?:licen[cs]e|notice|copying)(?:[-.][a-z0-9_-]+)?", path.name, re.I):
                if path.is_file() and not path.is_symlink():
                    parts.append(path.read_text("utf-8", errors="replace").strip() + "\n")
    return "\n".join(parts).replace("\r\n", "\n").encode()


def files() -> dict[str, bytes]:
    if not (DIST / "index.html").is_file():
        raise SystemExit("Build ui first")
    result = {}
    fixed = {"backend/accounts.py", "backend/backup.py", "backend/main.py",
             "backend/core/model_target.py", "backend/core/runtime.py", "backend/requirements-core.lock",
             "scripts/aide.py", "start.bat", "启动Aide.ps1", "docs/portable.md"}
    tracked = subprocess.check_output(["git", "ls-files", "-z", "--", "backend"], cwd=ROOT).decode().split("\0")
    selected = fixed | {path for path in tracked if SOURCE.fullmatch(path) and PurePosixPath(path).name not in SKIP}
    for name in sorted(selected):
        path = ROOT / name
        if path.is_symlink() or not path.resolve().is_relative_to(ROOT):
            raise ValueError("Unexpected path in core sources")
        data = path.read_bytes().replace(b"\r\n", b"\n")
        if name.endswith(".bat"):
            data = data.replace(b"\n", b"\r\n")
        result["README.md" if name == "docs/portable.md" else name] = data
    for path in sorted(DIST.rglob("*")):
        if not path.is_file():
            continue
        name = path.relative_to(DIST).as_posix()
        if name in {"index.html", "ai-assistant.svg", "aide-dawn.webp"} or ASSETS.fullmatch(name) or PDFJS.fullmatch(name):
            if path.is_symlink() or not path.resolve().is_relative_to(DIST.resolve()):
                raise ValueError("Unexpected path in static assets")
            result["backend/static/" + name] = path.read_bytes()
        elif name != "vite.svg":
            raise ValueError(f"Unexpected build output {name}. Inspect it before packaging.")
    result["THIRD-PARTY-NOTICES.txt"] = notices()
    manifest = {"version": VERSION, "sha256": {key: sha(value) for key, value in sorted(result.items())}}
    result["manifest.json"] = (json.dumps(manifest, ensure_ascii=False, indent=2) + "\n").encode()
    return result


def write_archive(destination: Path, resources: dict[str, bytes]) -> Path:
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=destination.parent, prefix=".package-") as tmp:
        archive = Path(tmp) / destination.name
        with zipfile.ZipFile(archive, "w") as z:
            for key, value in sorted(resources.items()):
                info = zipfile.ZipInfo(key, date_time=(1980, 1, 1, 0, 0, 0))
                info.create_system = 3
                info.external_attr = 0o100644 << 16
                z.writestr(info, value, compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
        with zipfile.ZipFile(archive) as z:
            if z.testzip() is not None:
                raise ValueError("Release CRC mismatch")
        os.replace(archive, destination)
    print(f"Created {destination.name} ({len(resources)} files, {destination.stat().st_size:,} bytes)")
    print(f"SHA-256 {sha(destination.read_bytes())}")
    return destination


def package() -> Path:
    return write_archive(OUTPUT, {f"{NAME}/{key}": value for key, value in files().items()})


def demo_snapshot(*, update: bool) -> None:
    """GitHub serves raw HTML as text/plain. Keep a one-file download next to it."""
    page = ROOT / "demo" / "Aide-demo.html"
    download = page.with_suffix(".zip")
    built = (ROOT / "output" / page.name).read_bytes()
    if update:
        page.parent.mkdir(exist_ok=True)
        page.write_bytes(built)
        write_archive(download, {page.name: built})
    if page.read_bytes() != built:
        raise ValueError("Stale demo HTML. Rebuild the demo and run scripts/package_release.py --update-demo")
    with zipfile.ZipFile(download) as archive:
        if archive.namelist() != [page.name] or archive.read(page.name) != built:
            raise ValueError("Unexpected demo archive. Run scripts/package_release.py --update-demo")
    print(f"PASS  The public HTML and ZIP match the offline build ({sha(built)}).")


def verify(archive: Path):
    # Only called on the archive we just generated. Keep a space in the path
    # to exercise quoting, and an empty data folder outside the release tree.
    with tempfile.TemporaryDirectory(prefix="Aide package ") as tmp:
        root = Path(tmp) / NAME
        with zipfile.ZipFile(archive) as z:
            z.extractall(tmp)
        manifest = json.loads((root / "manifest.json").read_text("utf-8"))
        for key, digest in manifest["sha256"].items():
            if sha((root / key).read_bytes()) != digest:
                raise ValueError(f"Release digest mismatch for {key}")
        env = {**os.environ, "PYTHONUTF8": "1", "PYTHONPATH": "", "AIDE_DATA_DIR": str(Path(tmp) / "test data")}
        run = [sys.executable, "scripts/aide.py"]
        for command in (["setup"], ["check"]):
            subprocess.run(run + command, cwd=root, env=env, check=True, timeout=240)
        python = root / (".venv-core/Scripts/python.exe" if os.name == "nt" else ".venv-core/bin/python")
        subprocess.run([python, "-I", ROOT / "scripts/smoke_release.py"], cwd=root, env=env, check=True, timeout=80)
    print("PASS  Clean installation, account creation, HTTP, restore and UI resource checks.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--verify", action="store_true", help="Install and test the new bundle in a temporary folder")
    mode.add_argument("--update-demo", action="store_true", help="Refresh the tracked offline downloads from output/")
    mode.add_argument("--check-demo", action="store_true", help="Require the public ZIP and HTML to match the source build")
    args = parser.parse_args()
    if args.update_demo or args.check_demo:
        demo_snapshot(update=args.update_demo)
    elif args.verify:
        verify(package())
    else:
        package()
