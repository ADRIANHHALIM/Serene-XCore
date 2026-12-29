# Admin research copy

This optional overlay copies a reviewed release. It cannot read the clinical database or uploads.
It is not disaster recovery. Never point approved or scratch at production storage.

## One-time deployment

1. Under /etc/serene-xcore/research create queue, scratch and auth writable by UID 1000
   (verify the xcore container UID matches). Restrict to that UID. Provide encrypted scratch
   space for the entire release. Mount an independent reviewer-owned approved directory
   readable by UID 1000. Keep secrets and releases outside the repository.
2. In auth/rclone.conf configure a single Google Drive remote named research using
   rclone config and the authorized Drive account. Keep the config private and writable
   for OAuth refresh. Verify the destination owner, private sharing and write access.
   Use the folder ID from the verified My Drive link as RESEARCH_FOLDER_ID in the
   deployment shell. The connector session does not authenticate this worker.
3. From the repo root use docker compose -f deploy/docker-compose.prod.yml -f deploy/research/compose.yml
   with config --quiet first, then up -d --build in staging. Use one worker and one queue.
   Only the worker needs Google egress. Test a synthetic batch first, download and verify
   hashes, case links and annotation alignment before authorizing research use.

## Review contract

An independent reviewer must supply a de-identified snapshot with consistent replacement
IDs across all files. Review headers, pixel text, reconstructable anatomy, free text,
captures, filenames, embedded attachments and reports. Do not include mapping keys.
This worker checks approval flags and hashes, it cannot anonymize or establish consent.

Publish approved/release.json atomically after review. It is a JSON object with approved
and deidentified both boolean true, batch a random 32-character lowercase hex ID, and
files a map of each approved relative path to its lowercase SHA-256 digest. Only listed
files are copied. Use a new batch for revisions. Each case is a separate random 32-hex
directory with case.json, series.json, annotations.json, snapshots.json, plans.json,
reports.json, features.json and images/ containing at least one reviewed file. Include
all related captures, renders, report files, measurements, feature state and geometry in
the inventory. Represent absent collections with empty arrays. Paths use ASCII letters,
numbers, dot, underscore and hyphen, starting with a letter or number. No links.
Verify completeness against the reviewed inventory separately. The worker cannot detect
omissions from the database. Keep the release immutable until verification completes.

In Admin > Storage select Salin ke Google Drive. Refreshing the page preserves the job.
A failed batch may be partial. Retry the same release to fill missing files. No sync,
move or remote cleanup runs. Verify the exact batch and manifest before use. Inspect
scratch after abrupt shutdown for orphaned temporary snapshots. Worker status describes
the last run only. Remove the overlay to disable the feature.

## Native worker without Docker

Use a dedicated service account on the host with no access to clinical storage.
Install Python 3.10+ and rclone. Set RESEARCH_WORKER_ROOT to a private absolute
directory outside the repository with the same queue, approved, auth and scratch
subdirectories described above. In the backend environment set RESEARCH_QUEUE_DIR
to the absolute path of that queue and restart the backend. Share only the queue.
The backend needs read/write permission there. Keep the OAuth config worker-only.

Set RESEARCH_FOLDER_ID to the verified destination ID in the worker environment.
Configure the research Drive remote once using
`rclone config --config "$RESEARCH_WORKER_ROOT/auth/rclone.conf"`.
Run `python3 -B deploy/research/worker.py` under a process supervisor. Startup
checks the remote folder before sending a heartbeat. Do not start the Docker
worker against the same queue. The upload quota remains unchanged by a copy.

## Require a verified copy before deleting a study

Set RESEARCH_DELETE_BACKUP_FOLDER_ID on the API to the same folder ID as
RESEARCH_FOLDER_ID on the worker. Set RESEARCH_QUEUE_DIR on the API to the
worker queue. The shared delete endpoint will then require a current receipt
after its existing role and study checks.

For a reviewed release dedicated to one study, read its current database
version from GET /api/v1/admin/storage/research-backup/studies/{study_id}/version
as a platform admin. Verify the package corresponds to that snapshot. In
release.json add a studies map keyed by the decimal study ID, with case set
to the approved case directory and version set to the returned digest.
Internal study IDs remain in the local approval and receipt.

A delete request without a match queues the published release and returns
study_backup_required. Retry after the worker reports verification. An
offline worker blocks deletion. The API does not export or approve clinical
material. The version digest covers the tracked database records and does
not detect direct changes to files on disk. Keep source storage immutable
outside the application while preparing and verifying a release.
