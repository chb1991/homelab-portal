#!/usr/bin/env python3
"""Generate or verify canonical SHA256SUMS manifest for Homelab Portal releases (stdlib only)."""

import hashlib
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def extract_install_files():
    install_sh = (ROOT / "install.sh").read_text(encoding="utf-8")
    m = re.search(r"FILES=\(\s*([\s\S]*?)\n\)", install_sh)
    if not m:
        raise RuntimeError("Could not parse FILES=() array from install.sh")
    rels = re.findall(r'"([^"]+)"', m.group(1))
    return ["install.sh"] + rels


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def generate(output_path: Path):
    files = extract_install_files()
    lines = []
    for rel in files:
        p = ROOT / rel
        if not p.is_file():
            raise FileNotFoundError(f"Missing release file: {rel}")
        lines.append(f"{sha256_file(p)}  {rel}")
    output_path.write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")
    print(f"Generated {output_path.name} with {len(lines)} entries.")


def verify(manifest_path: Path):
    files = extract_install_files()
    expected = {}
    for line in manifest_path.read_text(encoding="utf-8").splitlines():
        parts = line.strip().split()
        if len(parts) == 2 and len(parts[0]) == 64:
            expected[parts[1]] = parts[0].lower()
    for rel in files:
        want = expected.get(rel)
        if not want:
            raise RuntimeError(f"Missing manifest entry: {rel}")
        got = sha256_file(ROOT / rel)
        if got != want:
            raise RuntimeError(f"Checksum mismatch for {rel}: got {got}, want {want}")
    print(f"Verified all {len(files)} entries in {manifest_path.name} OK.")


if __name__ == "__main__":
    out = ROOT / "SHA256SUMS"
    if "--verify" in sys.argv:
        verify(out)
    else:
        generate(out)
