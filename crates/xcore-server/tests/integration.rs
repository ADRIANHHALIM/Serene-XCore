pub(crate) static WEBHOOK_DISPATCH_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

#[path = "integration/access_policy.rs"]
mod access_policy;
#[path = "integration/analysis_cases.rs"]
mod analysis_cases;
#[path = "integration/analysis_renders.rs"]
mod analysis_renders;
#[path = "integration/analysis_reports.rs"]
mod analysis_reports;
#[path = "integration/annotations.rs"]
mod annotations;
#[path = "integration/auth.rs"]
mod auth;
#[path = "integration/conversion_ws.rs"]
mod conversion_ws;
#[path = "integration/derived_captures.rs"]
mod derived_captures;
#[path = "integration/device_scales.rs"]
mod device_scales;
#[path = "integration/e2e_clinical_workflow.rs"]
mod e2e_clinical_workflow;
#[path = "integration/embed_and_csp.rs"]
mod embed_and_csp;
#[path = "integration/health.rs"]
mod health;
#[path = "integration/imaging_endpoints.rs"]
mod imaging_endpoints;
#[path = "integration/migrations.rs"]
mod migrations;
#[path = "integration/mixed_dicom_gallery.rs"]
mod mixed_dicom_gallery;
#[path = "integration/patients_and_quota.rs"]
mod patients_and_quota;
#[path = "integration/phase9_authorization.rs"]
mod phase9_authorization;
#[path = "integration/shares.rs"]
mod shares;
#[path = "integration/spa_serving.rs"]
mod spa_serving;
#[path = "integration/studies.rs"]
mod studies;
#[path = "integration/volume_cache_and_etag.rs"]
mod volume_cache_and_etag;
#[path = "integration/volume_scalar_stats.rs"]
mod volume_scalar_stats;
#[path = "integration/webhooks.rs"]
mod webhooks;
#[path = "integration/workflow_readiness.rs"]
mod workflow_readiness;
#[path = "integration/workspace_contract.rs"]
mod workspace_contract;
