# Academic Workflow (Student → Dentist / DPJP)

## Alur Kerja
```mermaid
flowchart TD
    S["Student (Submit Case / Study)"] --> P["Pending Review (v1)"]
    P -->|"DPJP: Request Revision"| R["Revision Requested"]
    R -->|"Student: Resubmit Revision (v+1)"| P
    P -->|"DPJP: Approve"| A["Approved (Locked)"]
    P -->|"DPJP: Reject"| J["Rejected (Locked)"]
```

## Implementasi Utama
- **Backend:** `crates/xcore-server/src/student_approvals.rs`
  - Validasi kepemilikan `study_id`, `patient_id`, dan `analysis_case_id` saat pengajuan.
  - Isolasi ketat pada `get_student_approval_detail` (DPJP hanya melihat studi/kasus yang diajukan).
  - Penguncian keputusan final (`409 Conflict` bila `approved`/`rejected` coba ditimpa).
  - `POST /api/v1/student-approvals/{id}/resubmit` menaikkan `submission_version` dan mencatat `decision_history`.
- **Frontend:** `frontend/src/pages/dentist-portal/x-core/StudentApprovalsPage.jsx` & `SideBar.jsx`
  - Mahasiswa mengakses **My Submissions** (`/student-approvals`), melihat catatan revisi, dan menekan **Resubmit Revision**.
  - DPJP mengakses **Student Approval**, membuka viewer read-only (`/?studyId={id}&readOnly=1`), serta memilih **Approve**, **Request Revision**, atau **Reject**.
