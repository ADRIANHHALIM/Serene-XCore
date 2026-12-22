# Implant & Nerve Concurrency

## Sequence Diagram
```mermaid
sequenceDiagram
    participant A as Device A (Owner)
    participant B as Device B (Owner)
    participant DB as PostgreSQL (study_implant_plans)
    A->>DB: PUT expectedVersion=1 (UPDATE ... WHERE version=1)
    B->>DB: PUT expectedVersion=1 (UPDATE ... WHERE version=1)
    DB-->>A: 200 OK (version=2)
    DB-->>B: 409 Conflict (implant_plan_version_conflict, currentVersion=2)
```

## Kontrak API
- **Resource Identity:** `(study_id, normalized_series_uid)`.
- **First Creation:** `expectedVersion = 0` menggunakan `INSERT ... ON CONFLICT DO NOTHING RETURNING ...` → `version = 1`.
- **Conditional Update:** `expectedVersion > 0` menggunakan `UPDATE ... WHERE study_id = $1 AND series_uid = $2 AND version = $6 RETURNING ...` → `version = N + 1`.
- **Missing `expectedVersion`:** `428 Precondition Required` (`expected_version_required`).
- **Negative `expectedVersion`:** `400 Bad Request` (`invalid_expected_version`).
- **Stale / Future `expectedVersion`:** `409 Conflict` (`implant_plan_version_conflict`).
- **Frontend:** `VolumeViewer3D.jsx` menserialisasi save per resource, menghentikan autosave saat `409`, menampilkan `Version Conflict` + tombol `Reload`, serta melakukan flush `keepalive` saat unmount/beforeunload jika dirty dan tidak conflict.
