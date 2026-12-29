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


def validate_folder_name(name):
    validate(isinstance(name, str) and bool(re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._ -]{0,127}", name)))
    validate(".." not in name and not name.endswith(" "))
    return name


def snapshot(root, release, target, flatten_single_case=False):
    validate(release["approved"] is True and release["deidentified"] is True)
    validate(re.fullmatch(r"[a-f0-9]{32}", release["batch"]))
    files = release["files"]
    validate(isinstance(files, dict) and files)
    cases = {}
    manifest_files = {}
    for name, expected in files.items():
        parts = name.split("/")
        validate(len(parts) >= 2 and re.fullmatch(r"[a-f0-9]{32}", parts[0]))
        validate(all(re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,127}", p) for p in parts))
        rel_in_case = "/".join(parts[1:])
        cases.setdefault(parts[0], set()).add(rel_in_case)
        src = root
        for part in parts:
            src = src / part
            validate(not src.is_symlink())
        validate(src.is_file() and src.stat().st_nlink == 1)
        out_name = rel_in_case if flatten_single_case else name
        dest = target / out_name
        dest.parent.mkdir(parents=True, exist_ok=True)
        digest = hashlib.sha256()
        with src.open("rb") as reader, dest.open("xb") as writer:
            while chunk := reader.read(1024 * 1024):
                digest.update(chunk)
                writer.write(chunk)
        validate(digest.hexdigest() == expected)
        manifest_files[out_name] = expected
    if flatten_single_case:
        validate(len(cases) == 1)
    for names in cases.values():
        has_root = REQUIRED <= names
        has_metadata_dir = {f"metadata/{r}" for r in REQUIRED} <= names
        validate((has_root or has_metadata_dir) and any(n.startswith("images/") for n in names))
    manifest_doc = {"batch": release["batch"], "files": manifest_files}
    if "folder_name" in release:
        manifest_doc["folder_name"] = validate_folder_name(release["folder_name"])
    if "studies" in release:
        manifest_doc["studies"] = release["studies"]
    (target / "manifest.json").write_text(json.dumps(manifest_doc, indent=2, sort_keys=True))


def approved_studies(release):
    studies = release.get("studies", {})
    validate(isinstance(studies, dict))
    cases = {name.split("/", 1)[0] for name in release["files"]}
    mapped = set()
    for study_id, entry in studies.items():
        validate(re.fullmatch(r"[1-9][0-9]{0,18}", study_id))
        validate(isinstance(entry, dict) and set(entry) == {"case", "version"})
        validate(entry["case"] in cases and entry["case"] not in mapped)
        validate(re.fullmatch(r"[a-f0-9]{64}", entry["version"]))
        mapped.add(entry["case"])
    return studies


def transfer():
    approval = SOURCE / "release.json"
    if not approval.exists():
        return "empty"
    validate(not approval.is_symlink())
    raw = approval.read_bytes()
    release = json.loads(raw)
    named_folder = validate_folder_name(release["folder_name"]) if "folder_name" in release else None
    with tempfile.TemporaryDirectory(dir=ROOT / "scratch") as temp:
        snapshot(SOURCE, release, Path(temp), flatten_single_case=bool(named_folder))
        studies = approved_studies(release)
        validate(approval.read_bytes() == raw)
        folder = os.environ["RESEARCH_FOLDER_ID"]
        validate(re.fullmatch(r"[A-Za-z0-9_-]{10,128}", folder))
        if named_folder:
            remote = "research:" + named_folder
        else:
            remote = "research:" + release["batch"] + "-" + hashlib.sha256((Path(temp) / "manifest.json").read_bytes()).hexdigest()

        def drive(action, *args):
            subprocess.run(["rclone", action, *args, "--config", str(CONFIG),
                            "--drive-root-folder-id", folder, "--drive-skip-shortcuts",
                            "--timeout", "60s", "--retries", "3",
                            "--low-level-retries", "3"], check=True, timeout=86400,
                           stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                           stderr=subprocess.DEVNULL)

        # Only a package dedicated to one study can replace another without
        # affecting unrelated cases in a shared research release.
        dedicated = len(studies) == 1 and len({n.split("/", 1)[0] for n in release["files"]}) == 1
        previous = None
        if dedicated:
            study_id, mapping = next(iter(studies.items()))
            receipt_name = f"verified-study-{study_id}.json"
            receipt_path = QUEUE / receipt_name
            if receipt_path.exists():
                previous = json.loads(receipt_path.read_text())
                validate(previous["folder"] == folder and previous["case"] == mapping["case"])
                if not named_folder:
                    validate(re.fullmatch(r"research:[a-f0-9]{32}-[a-f0-9]{64}", previous["remote"]))
                if previous["version"] == mapping["version"] and not named_folder:
                    validate(previous["remote"] == remote)
            receipt = {"remote": remote, "folder": folder, **mapping}
            if named_folder:
                receipt["folder_name"] = named_folder

        if named_folder:
            drive("sync", temp, remote, "--checksum", "--drive-use-trash=true")
        elif not previous or previous["remote"] != remote:
            drive("copy", temp, remote, "--immutable", "--checksum")
        drive("check", temp, remote, "--download")
        if dedicated:
            if previous and previous["remote"] != remote:
                drive("purge", previous["remote"], "--drive-use-trash=true")
            publish(receipt_name, json.dumps(receipt, sort_keys=True))
        if studies:
            publish("verified-studies.json", json.dumps({
                "remote": remote, "folder": folder, "studies": studies}, sort_keys=True))
    return "verified"


def publish(name, value):
    with tempfile.NamedTemporaryFile(dir=QUEUE, mode="w", delete=False) as tmp:
        tmp.write(value)
        os.fchmod(tmp.fileno(), 0o640 if name.startswith("verified-stud") else 0o644)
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
