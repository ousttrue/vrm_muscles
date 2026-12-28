"""Build, install from the repository (served on localhost) and test in real Blenders.

  python blender/tests/run_blender.py <blender executable> [more ...] [--with <folder of an installed extension>]

Each Blender runs with its own temporary settings folder: yours are not touched. --with copies another extension
there (the VRM Add-on, to test reading its bone mapping).
"""

import argparse
import functools
import http.server
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import build  # noqa: E402


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass


def test(blender, site, port, extra):
    out = []
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        tmp = Path(tmp)
        env = {**os.environ, "BLENDER_USER_RESOURCES": str(tmp / "user"), "PYTHONIOENCODING": "utf-8"}
        # Blender ignores these when the folders do not exist, and would use the real settings
        for k in ("config", "scripts", "extensions"):
            (tmp / "user" / k).mkdir(parents=True)
            env[f"BLENDER_USER_{k.upper()}"] = str(tmp / "user" / k)

        def run(*args):
            r = subprocess.run([blender, *map(str, args)], env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=170)
            text = r.stdout.decode("utf-8", "replace")
            out.append(f"$ {' '.join(map(str, args))}\n{text}")
            if r.returncode:
                raise RuntimeError(f"exit {r.returncode}")
            return text

        try:
            archive = next(site.glob("*.zip"))
            where = run("--background", "--python-expr", "import bpy; print('CONFIG', bpy.utils.user_resource('CONFIG'))")
            if str(tmp) not in where:
                raise RuntimeError("the settings are not isolated")
            run("--command", "extension", "validate", archive)
            # our listing is the one Blender generates
            (tmp / "repo").mkdir()
            shutil.copy(archive, tmp / "repo")
            run("--command", "extension", "server-generate", "--repo-dir", tmp / "repo")
            theirs, ours = (json.loads((d / "index.json").read_text(encoding="utf-8")) for d in (tmp / "repo", site))
            if theirs["data"] != ours["data"] or theirs["version"] != ours["version"]:
                raise RuntimeError(f"index.json differs:\n{theirs}\n{ours}")
            run("--online-mode", "--command", "extension", "repo-add", "--name", "test", "--url", f"http://127.0.0.1:{port}/index.json", "test_repo")
            run("--online-mode", "--command", "extension", "install", "--sync", "--enable", "test_repo.vrm_muscles")
            args = []
            if extra:
                shutil.copytree(extra, tmp / "user/extensions/user_default" / Path(extra).name)
                args = ["--addons", f"bl_ext.user_default.{Path(extra).name}"]
            text = run("--background", *args, "--python-exit-code", "1", "--python", HERE / "blender_test.py")
            if "BLENDER TEST OK" not in text:
                raise RuntimeError("tests failed")
            return True, "\n".join(line for line in text.splitlines() if line.startswith(("Ran ", "OK")))
        except Exception as e:
            return False, "\n".join(out) + f"\n{e}"


def main():
    p = argparse.ArgumentParser()
    p.add_argument("blender", nargs="+")
    p.add_argument("--with", dest="extra")
    a = p.parse_args()
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        site = Path(tmp)
        build.build(site)
        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(site)))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        with ThreadPoolExecutor(3) as pool:
            results = list(pool.map(lambda b: test(b, site, server.server_address[1], a.extra), a.blender))
        server.shutdown()
    for b, (ok, text) in zip(a.blender, results):
        print(f"=== {'ok' if ok else 'FAILED'}: {b}\n{text}")
    sys.exit(not all(ok for ok, _ in results))


if __name__ == "__main__":
    main()
