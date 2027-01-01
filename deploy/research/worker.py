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
import shutil
import zipfile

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


def review_job(release, target, folder, flatten_single_case=False):
    studies = approved_studies(release)
    validate(len(studies) == 1 and release["folder"] == folder)
    study, mapping = next(iter(studies.items()))
    validate(mapping["case"] == release["batch"])
    has_media = False
    for name in release["files"]:
        case, path = name.split("/", 1)
        validate(case == mapping["case"])
        if path in REQUIRED or (path.startswith("metadata/") and path[len("metadata/"):] in REQUIRED):
            continue
        if path.startswith("images/"):
            has_media = True
            local_rel = path if flatten_single_case else name
            if path.endswith(".zip"):
                with zipfile.ZipFile(target / local_rel) as archive:
                    validate(len(archive.infolist()) > 0)
            continue
        raise ValueError("Unexpected file in release: " + path)
    validate(has_media)
    return None, None


def transfer(source=SOURCE):
    approval = source / "release.json"
    if not approval.exists():
        return "empty"
    validate(not approval.is_symlink())
    raw = approval.read_bytes()
    release = json.loads(raw)
    folder_name = validate_folder_name(release["folder_name"]) if "folder_name" in release else None
    flatten = folder_name is not None
    with tempfile.TemporaryDirectory(dir=ROOT / "scratch") as temp:
        snapshot(source, release, Path(temp), flatten_single_case=flatten)
        studies = approved_studies(release)
        validate(approval.read_bytes() == raw)
        folder = os.environ["RESEARCH_FOLDER_ID"]
        validate(re.fullmatch(r"[A-Za-z0-9_-]{10,128}", folder))
        review, reviewed = (
            review_job(release, Path(temp), folder, flatten_single_case=flatten)
            if source != SOURCE
            else (approval, raw)
        )
        if folder_name is not None:
            remote = "research:" + folder_name
        else:
            remote = "research:" + release["batch"] + "-" + hashlib.sha256((Path(temp) / "manifest.json").read_bytes()).hexdigest()

        def drive(action, *args):
            subprocess.run(["rclone", action, *args, "--config", str(CONFIG),
                            "--drive-root-folder-id", folder, "--drive-skip-shortcuts",
                            "--timeout", "60s", "--retries", "3", "--checkers", "2",
                            "--transfers", "2", "--tpslimit", "4",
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
                if previous.get("folder") != folder or previous.get("case") != mapping["case"]:
                    previous = None
            receipt = {"remote": remote, "folder": folder, **mapping}

        if review is not None:
            validate(review.read_bytes() == reviewed)
        same_verified = bool(
            previous
            and previous.get("remote") == remote
            and previous.get("version") == (next(iter(studies.values()))["version"] if dedicated else None)
        )
        if not same_verified:
            if folder_name is not None:
                drive("sync", temp, remote, "--checksum", "--drive-use-trash=true")
            else:
                drive("copy", temp, remote, "--immutable", "--checksum")
        for attempt in range(3):
            try:
                drive("check", temp, remote, "--download")
                break
            except subprocess.CalledProcessError:
                if attempt == 2:
                    raise
                time.sleep(5 * (attempt + 1))
        if review is not None:
            validate(review.read_bytes() == reviewed)
        if dedicated:
            if previous and previous.get("remote") and previous["remote"] != remote:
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
        for job in sorted(QUEUE.glob("job-*")):
            if not re.fullmatch(r"job-[a-f0-9]{32}", job.name) or job.is_symlink() or not job.is_dir():
                continue
            try:
                result = transfer(job)
            except Exception:
                result = "failed"
            shutil.rmtree(job)
            publish("status", result)
            publish("done-" + job.name[4:], result)
        if request.is_file():
            try:
                result = transfer()
            except Exception:
                result = "failed"
            print("Research backup:", result, flush=True)
            publish("status", result)
            request.unlink()
        time.sleep(2)
