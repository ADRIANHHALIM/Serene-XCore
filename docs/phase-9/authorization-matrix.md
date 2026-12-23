# Phase 9A — Authorization Matrix (Kondisi Baseline `60f959b`)

> Matriks berikut memetakan hak akses **aktual yang ditegakkan backend** pada baseline `60f959b`. Celah yang ditandai `GAP` diperbaiki pada **Phase 9B–9D**.

## 1. Capability Matrix (13 Actor × 14 Resource)

Legenda: `YES` = diizinkan, `NO` = ditolak (`403`), `RO` = read-only, `OWN` = hanya resource milik sendiri, `COND` = bergantung flag izin (`include_implant_plan` / `include_reports`), `GAP` = implementasi aktual belum sesuai kebijakan target.

| Actor | Patient Info | Study | 2D Image | CBCT Volume | Workspace Analysis | Saved Annotations | Measurements | Implant Planning | Nerve Tracing | PDF Metadata | PDF Download | Approval History | Sharing Mgmt | Clinical Mutations |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Student (Owner)** | OWN | OWN | OWN | OWN | OWN | OWN | OWN | OWN | OWN | OWN | OWN | OWN | NO (UI) / OWN study API | OWN |
| **Assigned DPJP** | Via detail | RO | RO | RO | RO (`GAP-9B-03`*) | RO | RO | RO | RO | RO (`GAP-9B-03`*) | RO (`GAP-9B-03`*) | RO + Decide pending | NO | NO |
| **Non-assigned DPJP** | NO | NO | NO | NO | NO | NO | NO | NO | NO | NO | NO | NO | NO | NO |
| **Study Owner** | OWN | YES | YES | YES | OWN | YES | YES | YES | YES | OWN | OWN | NO | YES | YES |
| **Analysis Case Owner** | OWN | OWN | OWN | OWN | YES | OWN | OWN | OWN | OWN | YES | YES | NO | YES (if owns studies) | YES |
| **Radiologist Dentist** | OWN | YES | YES | YES | YES | YES | YES | YES | YES | YES | YES | NO | YES | YES |
| **Recipient Dentist (Case Share)** | Via case detail | RO | RO | RO | RO | **GAP (`GAP-9D-01`)** | **GAP (`GAP-9D-01`)** | COND | COND | COND | COND | NO | NO | **GAP (`GAP-9D-01`)** |
| **Clinic Member (`dentist`)** | Same clinic | NO (unless owned/shared) | NO | NO | NO | NO | NO | NO | NO | NO | NO | NO | NO | Patient same-clinic only |
| **Clinic Director** | Same clinic RO | RO | RO | RO | RO | RO | RO | RO | RO | RO | RO | NO | NO | NO |
| **Administrator (`clinic_owner`/`clinic_admin_xcore`)** | Same clinic | RO | RO | RO | RO | RO | RO | RO | RO | RO | RO | NO | NO | NO |
| **Independent Direct Recipient (`source='direct'`)** | NO | RO | RO | RO | NO | RO + Add (**`GAP-9D-02`**) | RO + Add (**`GAP-9D-02`**) | RO | RO | NO | NO | NO | NO | Annotations only (**`GAP-9D-02`**) |
| **Case-Only Recipient (`source='case_bundle'`)** | Via case detail | RO | RO | RO | RO | **GAP (`GAP-9D-01`)** | **GAP (`GAP-9D-01`)** | COND | COND | COND | COND | NO | NO | **GAP (`GAP-9D-01`)** |
| **Revoked Recipient** | NO | NO | NO | NO | NO | NO | NO | NO | NO | NO | NO | NO | NO | NO |

*\*`GAP-9B-03`: Pada `60f959b`, `analysis_cases.rs` hanya membuka akses DPJP jika `ssa.analysis_case_id = c.id`; kasus/laporan yang dibuat setelah student submit berbasis `study_id` saja mengembalikan `403`.*

## 2. Sharing Permission Matrix (Case-Only Recipient)

| `includeImplantPlan` | `includeReports` | Study / 2D / CBCT | Implant Plan | Nerve Tracing | PDF Metadata (`reports`) | PDF Download (`/pdf`) |
| :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `TRUE` | `TRUE` | YES (RO) | YES (RO) | YES (RO) | YES | YES |
| `TRUE` | `FALSE` | YES (RO) | YES (RO) | YES (RO) | NO (stripped / `403`) | NO (`403`) |
| `FALSE` | `TRUE` | YES (RO) | NO (`403`) | NO (`403`) | YES | YES |
| `FALSE` | `FALSE` | YES (RO) | NO (`403`) | NO (`403`) | NO (stripped / `403`) | NO (`403`) |

> Jika recipient **juga** memiliki independent direct study share (`study_dentist_shares.source = 'direct'`), hak direct share tetap dihormati secara independen bahkan ketika case share dicabut atau `includeImplantPlan = FALSE`.
