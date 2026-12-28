"""Build a self-contained lab release. The only upload path here always passes --lab."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT / "release"
LAB = ROOT / ".lab"
TARGET = "https://mkt.bolegames.com/lab/liweifan/boleassets/"
PUBLISH_HASH = "eb519ee0e0ff60584b6a9d45b67f3328c6bb1b3531d99eb5c77a72ea052b32da"


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def inputs():
    paths = [ROOT / p for p in (".gitignore", "index.html", "package.json", "package-lock.json", "vite.config.js",
                                 "release/app.json", "release/requirements.txt", "AGENTS.md", "release/发布规矩.md")]
    for folder in ("src", "public", "tools"):
        paths.extend(p for p in (ROOT / folder).rglob("*") if p.is_file() and "__pycache__" not in p.parts)
    paths.extend(BACKEND.glob("*.py"))
    for p in paths:
        if p.name.startswith(".env") or p.is_symlink() or not p.resolve().is_relative_to(ROOT):
            raise ValueError("Unexpected input " + p.name)
    return {p.relative_to(ROOT).as_posix(): digest(p) for p in sorted(paths)}


def files(folder):
    return {p.relative_to(folder).as_posix(): digest(p) for p in sorted(folder.rglob("*"))
            if p.is_file() and "__pycache__" not in p.parts}


def build():
    src = inputs()
    build_id = hashlib.sha256(json.dumps(src, sort_keys=True).encode()).hexdigest()[:12]
    LAB.mkdir(exist_ok=True)
    run = Path(tempfile.mkdtemp(prefix=build_id+"-", dir=LAB))
    stage = run / "release"
    subprocess.run(["node", "node_modules/vite/bin/vite.js", "build", "--outDir", str(stage)], cwd=ROOT,
                   env={**os.environ, "VITE_BA_BUILD": build_id}, check=True)
    for filename in src:
        if not filename.startswith("release/"):
            continue
        file = ROOT / filename
        if file.suffix == ".py":
            compile(file.read_bytes(), filename, "exec")
        shutil.copy2(file, stage / file.name)
    meta = json.dumps({"build": build_id})
    (stage / "version.json").write_text(meta, encoding="utf8")
    html = (stage / "index.html").read_text(encoding="utf8")
    entries = list((stage / "assets").glob("index-*.js"))
    if len(entries) != 1 or entries[0].name not in html or build_id not in entries[0].read_text(encoding="utf8"):
        raise RuntimeError("Build misaligned")
    if inputs() != src:
        raise RuntimeError("Source changed during build")
    manifest = {"build": build_id, "inputs": src, "files": files(stage)}
    (run / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf8")
    with zipfile.ZipFile(run / "source.zip", "x", zipfile.ZIP_DEFLATED) as z:
        for name in src:
            z.write(ROOT / name, name)
        z.write(run / "manifest.json", "build-manifest.json")
    for p in stage.rglob("*"):
        if p.is_file() and (p.parent != stage or p.suffix in (".html", ".ico", ".png") or p.name == "version.json"):
            out = BACKEND / p.relative_to(stage)
            out.parent.mkdir(exist_ok=True, parents=True)
            shutil.copy2(p, out)
    # Only retire verified build outputs. Never move unknown files from release/assets.
    known = set()
    for path in LAB.glob("*/manifest.json"):
        for name, hashed in json.loads(path.read_text(encoding="utf8"))["files"].items():
            if name.startswith("assets/"):
                known.add((name, hashed))
    for asset in (BACKEND / "assets").glob("*"):
        if not asset.is_file() or asset.is_symlink() or asset.resolve().parent != BACKEND / "assets":
            continue
        name = asset.relative_to(BACKEND).as_posix()
        if name not in manifest["files"] and (name, digest(asset)) in known:
            retired = run / "previous-assets"
            retired.mkdir(exist_ok=True)
            asset.rename(retired / asset.name)
    (LAB / "current").write_text(run.name, encoding="utf8")
    print("Build", build_id, entries[0].name, run)


def current():
    run = (LAB / (LAB / "current").read_text(encoding="utf8")).resolve()
    if run.parent != LAB:
        raise RuntimeError("Invalid build path")
    manifest = json.loads((run / "manifest.json").read_text(encoding="utf8"))
    stage = run / "release"
    if inputs() != manifest["inputs"] or files(stage) != manifest["files"]:
        raise RuntimeError("Rebuild required")
    return run, stage, manifest


def publish_lab():
    run, stage, manifest = current()
    conf = json.loads((stage / "app.json").read_text(encoding="utf8"))
    if conf["slug"] != "boleassets" or conf["type"] != "python" or digest(stage / "publish.py") != PUBLISH_HASH:
        raise RuntimeError("Unexpected destination or publisher")
    if (run / "passed").read_text().strip() != digest(run / "manifest.json"):
        raise RuntimeError("Tests required")
    sys.path.insert(0, str(stage))
    import publish
    env = publish.read_env(BACKEND)
    if set(env) != {"MKT_PUBLISH_KEY"} or not env["MKT_PUBLISH_KEY"]:
        raise RuntimeError("Check project publish configuration")
    if publish.SERVER != "https://mkt.bolegames.com":
        raise RuntimeError("Unexpected hub")
    with tempfile.TemporaryDirectory(dir=run) as tmp:
        archive = Path(tmp) / "check.zip"
        publish.pack(stage, archive, publish.MAX_WEB)
        with zipfile.ZipFile(archive) as z:
            if set(z.namelist()) != set(manifest["files"]) - {"publish.py"}:
                raise RuntimeError("Unexpected archive files")
            for name in z.namelist():
                if env["MKT_PUBLISH_KEY"].encode() in z.read(name):
                    raise RuntimeError("Configuration found inside bundle")
        shutil.copy2(archive, run / "lab-package.zip")
    result = subprocess.run([sys.executable, "-B", "publish.py", "--lab"], cwd=stage,
                            env={**os.environ, **env, "PYTHONIOENCODING": "utf-8"},
                            stdout=subprocess.PIPE, encoding="utf8", check=False)
    print(result.stdout)
    if result.returncode or TARGET not in result.stdout:
        raise RuntimeError("Lab publish not confirmed")
    (run / "lab-receipt.txt").write_text(result.stdout, encoding="utf8")
    print("Confirmed lab", manifest["build"], TARGET)


if __name__ == "__main__":
    if sys.argv[1:] == ["--publish-lab"]:
        publish_lab()
    elif not sys.argv[1:]:
        build()
    else:
        raise SystemExit("Unexpected command")
