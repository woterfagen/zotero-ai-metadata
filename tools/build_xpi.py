"""Build the installable Zotero .xpi (a zip with forward-slash paths)."""
from __future__ import annotations

import json
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TOP_LEVEL = ("manifest.json", "bootstrap.js", "prefs.js")


def collect_files() -> list[tuple[Path, str]]:
    files: list[tuple[Path, str]] = []
    for name in TOP_LEVEL:
        path = ROOT / name
        if not path.is_file():
            raise SystemExit(f"missing required file: {name}")
        files.append((path, name))
    content = ROOT / "content"
    if not content.is_dir():
        raise SystemExit("missing content directory")
    for path in sorted(content.rglob("*")):
        if path.is_file() and not any(part.startswith(".") for part in path.parts):
            files.append((path, path.relative_to(ROOT).as_posix()))
    return files


def main() -> None:
    manifest = json.loads((ROOT / "manifest.json").read_text(encoding="utf-8"))
    version = manifest["version"]
    out_dir = ROOT / "dist"
    out_dir.mkdir(exist_ok=True)
    out_path = out_dir / f"zotero-ai-metadata-{version}.xpi"
    files = collect_files()
    with zipfile.ZipFile(out_path, "w", zipfile.ZIP_DEFLATED) as archive:
        for path, arcname in files:
            archive.write(path, arcname)
    print(f"built {out_path} ({out_path.stat().st_size} bytes, {len(files)} files)")
    for _, arcname in files:
        print("  " + arcname)


if __name__ == "__main__":
    main()
