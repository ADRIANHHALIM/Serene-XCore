# Serene-XCore engineering rules

Freeze the dentist and student workstations, clinical workflows, gallery, Copilot UI, reports, exports, embeds, imaging, viewers, planning, annotations and rendering. Treat frontend/src/pages/dentist-portal/x-core/** and crates/xcore-imaging/** as read-only. Extend protection to shared UI, assets, dependencies, services, APIs, schemas and configuration that can affect them. Verify zero protected diff and matching baseline hashes. Report findings separately under "WORKSTATION FROZEN — OWNER REVIEW REQUIRED". Only new explicit owner authorization can lift this freeze.

Never change patient data, annotations or plans, reprocess patient studies or regenerate existing caches. Use isolated services and synthetic or authorized de-identified fixtures. Keep sensitive evidence local and secrets out of logs.

Read applicable installed Pstack skills before each task. Trace callers, dynamic registration, builds, feature flags, external integrations, recovery and tests before deleting anything. Search silence alone proves nothing. Keep uncertain code and avoid speculative abstractions.

Record baseline, diff, commands, exit codes, regressions and runtime evidence. Execute each affected feature before and after against the real application. Check permissions, API responses, persistence, reload, browser errors and screenshots across supported themes and sizes. Report blocked checks honestly. Never fabricate results or claim success from builds alone.

Preserve user edits. Review the full diff, run relevant builds and tests and stage only intended paths. Commit each verified step separately on a dedicated branch, push immediately and verify the remote SHA. Skip empty commits. Never force push or automatically merge into main.
