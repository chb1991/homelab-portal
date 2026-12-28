#!/usr/bin/env python3
"""Generate or verify canonical SHA256SUMS manifest and cross-file version sync (stdlib only)."""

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


def verify_versions() -> str:
    """Verify VERSION stays synchronized across backend, installer, SW, Web UI, and TV static bundles."""
    ver = (ROOT / "VERSION").read_text(encoding="utf-8").strip()
    if not re.match(r"^\d+\.\d+\.\d+$", ver):
        raise RuntimeError(f"Invalid VERSION format: {ver!r}")

    checks = [
        ("portal/__init__.py", rf'__version__\s*=\s*"{re.escape(ver)}"'),
        ("install.sh", rf'REF="\$\{{REF:-v{re.escape(ver)}\}}"'),
        ("html/sw.js", rf'const\s+APP_VERSION\s*=\s*"{re.escape(ver)}"'),
        ("html/index.html", rf'href="app\.css\?v={re.escape(ver)}"'),
        ("html/index.html", rf'href="css/device-studio\.css\?v={re.escape(ver)}"'),
        ("html/index.html", rf'href="css/rack-wiring\.css\?v={re.escape(ver)}"'),
        ("html/index.html", rf'href="css/crafted-motion\.css\?v={re.escape(ver)}"'),
        ("html/index.html", rf'href="css/porcelain-os\.css\?v={re.escape(ver)}"'),
        ("html/index.html", rf'href="css/clients-view\.css\?v={re.escape(ver)}"'),
        ("html/index.html", rf'href="css/health-audit\.css\?v={re.escape(ver)}"'),
        ("html/index.html", rf'href="css/qb-monitor\.css\?v={re.escape(ver)}"'),
        ("html/index.html", rf'href="css/proxy-routing\.css\?v={re.escape(ver)}"'),
        ("html/index.html", rf'src="js/portal-drawer\.js\?v={re.escape(ver)}"'),
        ("html/index.html", rf'data-lazy-topo="js/portal-topology\.js\?v={re.escape(ver)}"'),
        ("html/index.html", rf'data-lazy-particles="js/portal-topo-particles\.js\?v={re.escape(ver)}"'),
        ("html/index.html", rf'data-lazy-proxy="js/portal-proxy-routing\.js\?v={re.escape(ver)}"'),
        ("html/index.html", rf'data-lazy-changelog="js/portal-changelog\.js\?v={re.escape(ver)}"'),
        ("html/index.html", rf'src="js/portal-infra\.js\?v={re.escape(ver)}"'),
        ("html/index.html", rf'src="js/portal-health-audit\.js\?v={re.escape(ver)}"'),
        ("html/index.html", rf'src="js/portal-qb-monitor\.js\?v={re.escape(ver)}"'),
        ("html/index.html", rf'src="js/portal-rack\.js\?v={re.escape(ver)}"'),
        ("html/index.html", rf'src="js/portal-motion\.js\?v={re.escape(ver)}"'),
        ("html/index.html", rf'src="js/portal-porcelain\.js\?v={re.escape(ver)}"'),
        ("html/index.html", rf'src="js/portal-clients\.js\?v={re.escape(ver)}"'),
        ("html/index.html", rf'src="app\.js\?v={re.escape(ver)}"'),
        ("html/app.js", rf'const\s+CLIENT_APP_VERSION\s*=\s*"{re.escape(ver)}"'),
        ("html/tv/index.html", rf'href="tv\.css\?v={re.escape(ver)}"'),
        ("html/tv/index.html", rf'src="tv\.js\?v={re.escape(ver)}"'),
        ("html/tv/tv.js", rf'var\s+TV_ASSET_VERSION\s*=\s*"{re.escape(ver)}"'),
    ]
    mismatches = []
    for rel, pattern in checks:
        text = (ROOT / rel).read_text(encoding="utf-8")
        if not re.search(pattern, text):
            mismatches.append(f"{rel} (expected version {ver})")
    if mismatches:
        raise RuntimeError("Version consistency check failed:\n  - " + "\n  - ".join(mismatches))
    print(f"Verified version consistency across all {len(checks)} targets (v{ver}) OK.")
    return ver


def generate(output_path: Path):
    verify_versions()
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
    verify_versions()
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
    if "--check-versions" in sys.argv:
        verify_versions()
    elif "--verify" in sys.argv:
        verify(out)
    else:
        generate(out)
