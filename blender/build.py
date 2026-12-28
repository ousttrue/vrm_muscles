"""Build the extension and the static extension repository that GitHub Pages serves.

  python blender/build.py [output folder]     default: public/blender (Vite copies public/ into dist/)

Writes vrm_muscles-<version>.zip, index.json (the listing Blender reads) and index.html. Only the standard library
(Python 3.11+) is needed, not Blender. The listing is what `blender --command extension server-generate` writes:
blender/tests/run_blender.py compares the two.
"""

import hashlib
import html
import json
import sys
import tomllib
import zipfile
from pathlib import Path
from urllib.parse import urlencode

HERE = Path(__file__).resolve().parent
REPO = HERE.parent
SOURCE = HERE / "vrm_muscles"
LISTED = ("id", "schema_version", "name", "tagline", "version", "type", "maintainer", "license", "blender_version_min", "website", "permissions", "tags")
SITE = "https://ousttrue.github.io/vrm_muscles/"


def files():
    """Path in the zip -> file."""
    yield "blender_manifest.toml", SOURCE / "blender_manifest.toml"
    for p in sorted(SOURCE.glob("*.py")):
        yield p.name, p
    for p in sorted((REPO / "src/profile").glob("*.json")):
        yield f"profiles/{p.name}", p


def build(out):
    manifest = tomllib.loads((SOURCE / "blender_manifest.toml").read_text(encoding="utf-8"))
    if unknown := set(manifest) - set(LISTED):
        sys.exit(f"build.py does not list these manifest keys: {unknown}")
    out.mkdir(parents=True, exist_ok=True)
    for old in out.glob(f"{manifest['id']}-*.zip"):
        old.unlink()
    archive = out / f"{manifest['id']}-{manifest['version']}.zip"
    # the same bytes wherever it is built (time stamps, line ends)
    with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as z:
        for name, path in files():
            info = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.create_system = 3
            info.external_attr = 0o644 << 16
            z.writestr(info, path.read_bytes().replace(b"\r\n", b"\n"))
    data = archive.read_bytes()
    entry = {
        **{k: manifest[k] for k in LISTED if k in manifest},
        "archive_url": f"./{archive.name}",
        "archive_size": len(data),
        "archive_hash": f"sha256:{hashlib.sha256(data).hexdigest()}",
    }
    listing = {"version": "v1", "blocklist": [], "data": [entry]}
    (out / "index.json").write_text(json.dumps(listing, indent=2) + "\n", encoding="utf-8", newline="\n")
    # these parameters make the link a drop target: Blender offers to add the repository
    drop = f"{entry['archive_url']}?{urlencode({'repository': './index.json', 'blender_version_min': manifest['blender_version_min']})}"
    page = (HERE / "index.template.html").read_text(encoding="utf-8")
    for key, value in {"DROP": drop, "ZIP": entry["archive_url"], "FILE": archive.name, "VERSION": manifest["version"],
                       "BLENDER": manifest["blender_version_min"], "INDEX": f"{SITE}blender/index.json"}.items():
        page = page.replace(f"{{{{{key}}}}}", html.escape(value))
    (out / "index.html").write_text(page, encoding="utf-8", newline="\n")
    return archive


if __name__ == "__main__":
    print(build(Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else REPO / "public/blender"))
