"""One worker per queue. Only the independent reviewer can publish approvals."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import threading
import time

ROOT = Path(os.environ.get("RESEARCH_WORKER_ROOT", "/"))
QUEUE = ROOT / "queue"
SOURCE = ROOT / "approved"
CONFIG = ROOT / "auth" / "rclone.conf"
REQUIRED = {"case.json", "annotations.json", "snapshots.json", "plans.json",
            "reports.json", "features.json", "series.json"}


def validate(condition):
    if not condition:
        raise ValueError("Invalid release")


def snapshot(root, release, target):
    validate(release["approved"] is True and release["deidentified"] is True)
    validate(re.fullmatch(r"[a-f0-9]{32}", release["batch"]))
    files = release["files"]
    validate(isinstance(files, dict) and files)
    cases = {}
    for name, expected in files.items():
        parts = name.split("/")
        validate(len(parts) >= 2 and re.fullmatch(r"[a-f0-9]{32}", parts[0]))
        validate(all(re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,127}", p) for p in parts))
        cases.setdefault(parts[0], set()).add("/".join(parts[1:]))
        src = root
        for part in parts:
            src = src / part
            validate(not src.is_symlink())
        validate(src.is_file() and src.stat().st_nlink == 1)
        dest = target / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        digest = hashlib.sha256()
        with src.open("rb") as reader, dest.open("xb") as writer:
            while chunk := reader.read(1024 * 1024):
                digest.update(chunk)
                writer.write(chunk)
        validate(digest.hexdigest() == expected)
    for names in cases.values():
        validate(REQUIRED <= names and any(n.startswith("images/") for n in names))
    (target / "manifest.json").write_text(json.dumps({
        "batch": release["batch"], "files": files}, sort_keys=True))


def transfer():
    approval = SOURCE / "release.json"
    if not approval.exists():
        return "empty"
    validate(not approval.is_symlink())
    raw = approval.read_bytes()
    release = json.loads(raw)
    with tempfile.TemporaryDirectory(dir=ROOT / "scratch") as temp:
        snapshot(SOURCE, release, Path(temp))
        validate(approval.read_bytes() == raw)
        folder = os.environ["RESEARCH_FOLDER_ID"]
        validate(re.fullmatch(r"[A-Za-z0-9_-]{10,128}", folder))
        remote = "research:" + release["batch"] + "-" + hashlib.sha256(raw).hexdigest()
        for action, flags in [("copy", ["--immutable", "--checksum"]), ("check", ["--download"])]:
            subprocess.run(["rclone", action, temp, remote, "--config", str(CONFIG),
                            "--drive-root-folder-id", folder, "--drive-skip-shortcuts",
                            "--timeout", "2m", *flags], check=True, timeout=86400,
                           stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                           stderr=subprocess.DEVNULL)
    return "verified"


def publish(name, value):
    with tempfile.NamedTemporaryFile(dir=QUEUE, mode="w", delete=False) as tmp:
        tmp.write(value)
        os.fchmod(tmp.fileno(), 0o644)
    Path(tmp.name).replace(QUEUE / name)


def heartbeat():
    while True:
        publish("heartbeat", "")
        time.sleep(10)


if __name__ == "__main__":
    folder = os.environ.get("RESEARCH_FOLDER_ID", "")
    validate(ROOT.is_absolute() and re.fullmatch(r"[A-Za-z0-9_-]{10,128}", folder))
    validate(CONFIG.is_file() and SOURCE.is_dir() and (ROOT / "scratch").is_dir())
    # Only advertise readiness after a successful read of the configured Drive folder.
    subprocess.run(["rclone", "lsf", "research:", "--dirs-only", "--config", str(CONFIG),
                    "--drive-root-folder-id", folder], check=True, timeout=60,
                   stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    threading.Thread(target=heartbeat, daemon=True).start()
    request = QUEUE / "request"
    while True:
        if request.is_file():
            try:
                result = transfer()
            except Exception:
                result = "failed"
            print("Research backup:", result, flush=True)
            publish("status", result)
            request.unlink()
        time.sleep(2)
