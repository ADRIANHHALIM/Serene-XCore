use std::path::PathBuf;

use axum::body::Body;
use axum::http::{header, Method, Request, StatusCode};
use http_body_util::BodyExt;
use serde_json::{json, Value};
use sqlx::postgres::PgPoolOptions;
use tower::ServiceExt;
use uuid::Uuid;
use xcore_server::config::ServerConfig;
use xcore_server::{build_router, run_migrations, AppState};

async fn setup_test_pool() -> sqlx::PgPool {
    let url = std::env::var("DATABASE_URL").unwrap_or_else(|_| {
        panic!("DATABASE_URL must be set for mandatory PostgreSQL integration tests (no silent skip allowed)")
    });
    if url.trim().is_empty() {
        panic!("DATABASE_URL must not be empty for mandatory PostgreSQL integration tests");
    }
    let pool = PgPoolOptions::new()
        .max_connections(10)
        .connect(&url)
        .await
        .unwrap_or_else(|err| {
            panic!("Failed to connect to PostgreSQL test database (check host/port/service): {err}")
        });
    run_migrations(&pool).await.expect("run migrations");
    pool
}

async fn send_json(
    app: &axum::Router,
    method: Method,
    uri: &str,
    token: Option<&str>,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let mut builder = Request::builder().method(method).uri(uri);
    if let Some(tok) = token {
        builder = builder.header(header::AUTHORIZATION, format!("Bearer {tok}"));
    }
    let req = match body {
        Some(val) => builder
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(val.to_string()))
            .unwrap(),
        None => builder.body(Body::empty()).unwrap(),
    };
    let resp = app.clone().oneshot(req).await.unwrap();
    let status = resp.status();
    let bytes = resp.into_body().collect().await.unwrap().to_bytes();
    let val: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    (status, val)
}

fn test_config() -> ServerConfig {
    ServerConfig {
        port: 8080,
        database_url: None,
        jwt_secret: "workflow-readiness-test-secret".to_string(),
        storage_root: PathBuf::from("./target/test_storage_workflow_readiness"),
        frontend_dist_dir: Some(PathBuf::from("./frontend/dist")),
        allowed_origins: vec![],
        embed_frame_ancestors: String::new(),
    }
}

#[tokio::test]
async fn student_to_dpjp_approval_isolation_revision_and_final_lock() {
    let pool = setup_test_pool().await;

    let app = build_router(AppState::new(test_config(), Some(pool.clone())));
    let tag = Uuid::new_v4();

    // Register student, dpjp, outsider
    let (st, stu_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({
            "email": format!("wf-stu-{tag}@xcore.test"),
            "password": "Password123!",
            "full_name": "Student Workflow"
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let stu_id = stu_res["user"]["id"].as_i64().unwrap();

    // Switch role to student and re-login so JWT carries student role
    sqlx::query("UPDATE xcore_users SET roles = ARRAY['student']::TEXT[] WHERE id = $1")
        .bind(stu_id)
        .execute(&pool)
        .await
        .unwrap();
    let (st, stu_login) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/login",
        None,
        Some(json!({
            "email": format!("wf-stu-{tag}@xcore.test"),
            "password": "Password123!"
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let stu_token = stu_login["accessToken"].as_str().unwrap().to_string();

    let (st, dpjp_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({
            "email": format!("wf-dpjp-{tag}@xcore.test"),
            "password": "Password123!",
            "full_name": "Dr. DPJP"
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let dpjp_id = dpjp_res["user"]["id"].as_i64().unwrap();
    let dpjp_token = dpjp_res["accessToken"].as_str().unwrap().to_string();

    let (st, out_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({
            "email": format!("wf-out-{tag}@xcore.test"),
            "password": "Password123!",
            "full_name": "Dr. Outsider"
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let out_token = out_res["accessToken"].as_str().unwrap().to_string();

    // Seed 2 patients, 2 studies, 2 series, 2 analysis cases for student
    let pat_a: i64 = sqlx::query_scalar(
        "INSERT INTO xcore_patients (owner_user_id, full_name) VALUES ($1, 'Patient A') RETURNING id",
    )
    .bind(stu_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    let pat_b: i64 = sqlx::query_scalar(
        "INSERT INTO xcore_patients (owner_user_id, full_name) VALUES ($1, 'Patient B') RETURNING id",
    )
    .bind(stu_id)
    .fetch_one(&pool)
    .await
    .unwrap();

    let study_a: i64 = sqlx::query_scalar(
        "INSERT INTO imaging_studies (patient_id, dentist_id, study_date, description, modality, folder_name, status) VALUES ($1, $2, CURRENT_DATE, 'CBCT A', 'CBCT', $3, 'ready') RETURNING id",
    )
    .bind(pat_a)
    .bind(stu_id)
    .bind(format!("wf_study_a_{tag}"))
    .fetch_one(&pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO imaging_series (study_id, modality, description, num_slices, folder_path) VALUES ($1, 'CBCT', 'Axial A', 120, 'series_a')",
    )
    .bind(study_a)
    .execute(&pool)
    .await
    .unwrap();

    let case_a = Uuid::new_v4();
    let case_b = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO xcore_analysis_cases (id, patient_id, created_by, title, status, clinical_data, conclusion) VALUES ($1, $2, $3, 'Case A', 'DRAFT', '{\"clinical_notes\":\"Note A\"}'::jsonb, 'Diagnosis A')",
    )
    .bind(case_a)
    .bind(pat_a)
    .bind(stu_id)
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO xcore_analysis_cases (id, patient_id, created_by, title, status, clinical_data, conclusion) VALUES ($1, $2, $3, 'Case B Secret', 'DRAFT', '{}'::jsonb, 'Secret B')",
    )
    .bind(case_b)
    .bind(pat_b)
    .bind(stu_id)
    .execute(&pool)
    .await
    .unwrap();

    // Student submits Case A + Study A to DPJP
    let (st, created) = send_json(
        &app,
        Method::POST,
        "/api/v1/student-supervisors",
        Some(&stu_token),
        Some(json!({
            "supervisorDentistId": dpjp_id,
            "patientId": pat_a,
            "studyId": study_a,
            "analysisCaseId": case_a,
            "note": "Initial submission"
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED, "create approval failed: {created}");
    let approval_id = created["assignment"]["id"].as_i64().unwrap();
    assert_eq!(created["assignment"]["submissionVersion"], 1);

    // Outsider cannot inspect detail
    let (st, _) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/student-approvals/{approval_id}/detail"),
        Some(&out_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);

    // DPJP inspects detail: SQL works cleanly, and Case B is strictly isolated!
    let (st, detail) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/student-approvals/{approval_id}/detail"),
        Some(&dpjp_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK, "detail failed: {detail}");
    assert_eq!(detail["read_only"], true);
    assert_eq!(detail["studies"].as_array().unwrap().len(), 1);
    assert_eq!(detail["series"].as_array().unwrap().len(), 1);
    let cases = detail["analysisCases"].as_array().unwrap();
    assert_eq!(cases.len(), 1);
    assert_eq!(cases[0]["title"], "Case A");
    assert_eq!(cases[0]["diagnosisSummary"], "Diagnosis A");

    // DPJP requests revision
    let (st, rev) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/student-approvals/{approval_id}/decision"),
        Some(&dpjp_token),
        Some(json!({ "decision": "request_revision", "note": "Please refine nerve tracing" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK, "revision failed: {rev}");
    assert_eq!(rev["approval"]["status"], "revision_requested");

    // Student resubmits -> version increments to 2 and status returns to pending
    let (st, resub) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/student-approvals/{approval_id}/resubmit"),
        Some(&stu_token),
        Some(json!({ "note": "Updated nerve tracing" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK, "resubmit failed: {resub}");
    assert_eq!(resub["approval"]["status"], "pending");
    assert_eq!(resub["approval"]["submissionVersion"], 2);

    // Only one concurrent approval may claim success, even for identical requests.
    let path = format!("/api/v1/student-approvals/{approval_id}/decision");
    let approve = || {
        send_json(
            &app,
            Method::POST,
            &path,
            Some(&dpjp_token),
            Some(json!({ "decision": "approve", "note": "Approved" })),
        )
    };
    let (first, second) = tokio::join!(approve(), approve());
    let ((st, approved), (loser, _)) = if first.0 == StatusCode::OK {
        (first, second)
    } else {
        (second, first)
    };
    assert_eq!(loser, StatusCode::CONFLICT);
    assert_eq!(st, StatusCode::OK);
    assert_eq!(approved["approval"]["status"], "approved");

    // Final decision lock: attempting to overwrite approved -> rejected returns 409 Conflict
    let (st, locked) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/student-approvals/{approval_id}/decision"),
        Some(&dpjp_token),
        Some(json!({ "decision": "reject", "note": "Trying to overwrite" })),
    )
    .await;
    assert_eq!(st, StatusCode::CONFLICT, "expected 409 conflict: {locked}");
}

#[tokio::test]
async fn radiologist_implant_plan_email_share_and_full_case_share_lifecycle() {
    let pool = setup_test_pool().await;

    let app = build_router(AppState::new(test_config(), Some(pool.clone())));
    let tag = Uuid::new_v4();

    let rad_email = format!("wf-rad-{tag}@xcore.test");
    let rec_email = format!("wf-rec-{tag}@xcore.test");

    let (st, rad_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({
            "email": rad_email,
            "password": "Password123!",
            "full_name": "Dr. Radiologist"
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let rad_id = rad_res["user"]["id"].as_i64().unwrap();
    let rad_token = rad_res["accessToken"].as_str().unwrap().to_string();

    let (st, rec_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({
            "email": rec_email,
            "password": "Password123!",
            "full_name": "Dr. Specialist"
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let rec_id = rec_res["user"]["id"].as_i64().unwrap();
    let rec_token = rec_res["accessToken"].as_str().unwrap().to_string();

    // Seed patient, study, and analysis case owned by Radiologist
    let pat_id: i64 = sqlx::query_scalar(
        "INSERT INTO xcore_patients (owner_user_id, full_name) VALUES ($1, 'Implant Patient') RETURNING id",
    )
    .bind(rad_id)
    .fetch_one(&pool)
    .await
    .unwrap();

    let study_id: i64 = sqlx::query_scalar(
        "INSERT INTO imaging_studies (patient_id, dentist_id, study_date, description, modality, folder_name, status) VALUES ($1, $2, CURRENT_DATE, 'CBCT Implant', 'CBCT', $3, 'ready') RETURNING id",
    )
    .bind(pat_id)
    .bind(rad_id)
    .bind(format!("wf_imp_{tag}"))
    .fetch_one(&pool)
    .await
    .unwrap();

    let case_id = Uuid::new_v4();
    let item_id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO xcore_analysis_cases (id, patient_id, created_by, title, status, conclusion) VALUES ($1, $2, $3, 'Implant Planning Case', 'FINALIZED', 'Ready for surgery')",
    )
    .bind(case_id)
    .bind(pat_id)
    .bind(rad_id)
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO xcore_analysis_case_items (id, case_id, study_id, series_uid, source_instance_key, viewer_type, radiograph_type, display_order) VALUES ($1, $2, $3, 'series_1', 'series:series_1:legacy', '3d', 'OTHER', 0)",
    )
    .bind(item_id)
    .bind(case_id)
    .bind(study_id)
    .execute(&pool)
    .await
    .unwrap();

    // Radiologist saves implant plan & nerve canals to server
    let (st, saved_plan) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/x-core/studies/{study_id}/implant-plan"),
        Some(&rad_token),
        Some(json!({
            "seriesUid": "series_1",
            "expectedVersion": 0,
            "implants": [{ "id": "imp-36", "toothNumber": "36", "diameterMm": 4.1, "lengthMm": 10.0 }],
            "nerveCanals": [{ "id": "ian-left", "side": "left", "points": [[10.0, 20.0, 30.0]] }]
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK, "save implant plan failed: {saved_plan}");
    assert_eq!(saved_plan["version"], 1);

    // Recipient cannot access implant plan or case before sharing
    let (st, _) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/studies/{study_id}/implant-plan?seriesUid=series_1"),
        Some(&rec_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);

    let (st, _) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/analysis-cases/{case_id}"),
        Some(&rec_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);

    // Radiologist shares complete clinical case by email (cross-clinic / standalone)
    let (st, shared) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/x-core/analysis-cases/{case_id}/shares"),
        Some(&rad_token),
        Some(json!({
            "email": rec_email,
            "includeImplantPlan": true,
            "includeReports": true,
            "note": "Surgical implant plan attached"
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED, "case share failed: {shared}");
    assert_eq!(shared["bundledStudyIds"], json!([study_id]));

    // Recipient can now read the full analysis case AND the server-stored implant plan (read-only)
    let (st, rec_case) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/analysis-cases/{case_id}"),
        Some(&rec_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK, "recipient get case failed: {rec_case}");
    assert_eq!(rec_case["case"]["title"], "Implant Planning Case");

    let (st, rec_plan) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/studies/{study_id}/implant-plan?seriesUid=series_1"),
        Some(&rec_token),
        None,
    )
    .await;
    assert_eq!(
        st,
        StatusCode::OK,
        "recipient get implant plan failed: {rec_plan}"
    );
    assert_eq!(rec_plan["readOnly"], true);
    assert_eq!(rec_plan["implants"][0]["toothNumber"], "36");
    assert_eq!(rec_plan["nerveCanals"][0]["side"], "left");

    // Recipient cannot overwrite radiologist's implant plan
    let (st, _) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/x-core/studies/{study_id}/implant-plan"),
        Some(&rec_token),
        Some(json!({ "seriesUid": "series_1", "implants": [] })),
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);

    // Radiologist revokes case share -> recipient loses access to both case and bundled study/plan
    let (st, revoked) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/v1/x-core/analysis-cases/{case_id}/shares/{rec_id}"),
        Some(&rad_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK, "revoke failed: {revoked}");

    let (st, _) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/analysis-cases/{case_id}"),
        Some(&rec_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);

    let (st, _) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/studies/{study_id}/implant-plan?seriesUid=series_1"),
        Some(&rec_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);

    // Direct email share on study also works (fixing Gallery.jsx <-> shares.rs mismatch)
    let (st, email_share) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/x-core/studies/{study_id}/share"),
        Some(&rad_token),
        Some(json!({ "email": rec_email })),
    )
    .await;
    assert_eq!(
        st,
        StatusCode::OK,
        "email study share failed: {email_share}"
    );
    assert_eq!(email_share["share"]["recipientEmail"], rec_email);

    for (scope, visible) in [("all", true), ("shared", true), ("mine", false)] {
        let (status, list) = send_json(
            &app,
            Method::GET,
            &format!("/api/v1/x-core/studies?scope={scope}"),
            Some(&rec_token),
            None,
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{list}");
        assert_eq!(
            list.as_array()
                .unwrap()
                .iter()
                .any(|study| study["id"] == study_id),
            visible,
            "{scope}: {list}"
        );
    }
    let recent_path = format!("/api/v1/x-core/studies/{study_id}/share/recent-dentists");
    let (status, recent) = send_json(&app, Method::GET, &recent_path, Some(&rad_token), None).await;
    assert_eq!(status, StatusCode::OK, "{recent}");
    assert!(recent["dentists"]
        .as_array()
        .unwrap()
        .iter()
        .any(|entry| entry["email"] == rec_email));
    let (status, _) = send_json(&app, Method::GET, &recent_path, Some(&rec_token), None).await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Phase 8E: Overlapping share revocation safety
    // Recipient already has an independent direct study share. Now share the case too, then revoke the case share.
    // The direct study share MUST remain intact!
    let (st, _) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/x-core/analysis-cases/{case_id}/shares"),
        Some(&rad_token),
        Some(json!({ "email": rec_email })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);

    let (st, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/v1/x-core/analysis-cases/{case_id}/shares/{rec_id}"),
        Some(&rad_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // Case access is revoked...
    let (st, _) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/analysis-cases/{case_id}"),
        Some(&rec_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);

    // ...but the independent direct study share (and read-only implant plan) is still intact!
    let (st, still_accessible) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/studies/{study_id}/implant-plan?seriesUid=series_1"),
        Some(&rec_token),
        None,
    )
    .await;
    assert_eq!(
        st,
        StatusCode::OK,
        "direct share should survive case share revocation: {still_accessible}"
    );

    // Phase 8E: Optimistic concurrency control on implant plan (expectedVersion -> 409 Conflict)
    let (st, v2) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/x-core/studies/{study_id}/implant-plan"),
        Some(&rad_token),
        Some(json!({
            "seriesUid": "series_1",
            "expectedVersion": 1,
            "implants": [{ "id": "imp-36", "toothNumber": "36", "diameterMm": 4.3, "lengthMm": 11.5 }]
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK, "expectedVersion=1 update failed: {v2}");
    assert_eq!(v2["version"], 2);

    // Stale client with expectedVersion=1 trying to overwrite v2 must receive 409 Conflict
    let (st, conflict) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/x-core/studies/{study_id}/implant-plan"),
        Some(&rad_token),
        Some(json!({
            "seriesUid": "series_1",
            "expectedVersion": 1,
            "implants": []
        })),
    )
    .await;
    assert_eq!(
        st,
        StatusCode::CONFLICT,
        "expected 409 conflict on stale expectedVersion: {conflict}"
    );

    let plan_path = format!("/api/v1/x-core/studies/{study_id}/implant-plan");
    let share_path = format!("/api/v1/x-core/studies/{study_id}/share");
    let edit = json!({
        "seriesUid": "series_1", "expectedVersion": 2,
        "implants": [v2["implants"][0].clone(), {
            "id": "peer-implant", "toothNumber": "46",
            "collaboration": { "createdByName": "Untrusted payload" }
        }],
        "nerveCanals": [{ "id": "peer-nerve", "points": [[1,2,3],[3,4,5]] }]
    });
    let (status, _) = send_json(
        &app,
        Method::PUT,
        &plan_path,
        Some(&rec_token),
        Some(edit.clone()),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    let (status, share) = send_json(
        &app,
        Method::POST,
        &share_path,
        Some(&rad_token),
        Some(json!({"email": rec_email, "canEdit": true})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(share["share"]["canEdit"], true);
    let (status, listed) = send_json(
        &app,
        Method::GET,
        "/api/v1/x-core/studies?scope=shared",
        Some(&rec_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(listed
        .as_array()
        .unwrap()
        .iter()
        .any(|row| row["id"] == study_id && row["canEditSharedStudy"] == true));

    let (status, saved) =
        send_json(&app, Method::PUT, &plan_path, Some(&rec_token), Some(edit)).await;
    assert_eq!(status, StatusCode::OK, "{saved}");
    assert_eq!(saved["implants"][0], v2["implants"][0]);
    assert_eq!(saved["implants"][0]["collaboration"]["createdById"], rad_id);
    assert_eq!(saved["implants"][1]["collaboration"]["createdById"], rec_id);
    assert_eq!(
        saved["implants"][1]["collaboration"]["createdByName"],
        "Dr. Specialist"
    );
    assert_eq!(
        saved["nerveCanals"][0]["collaboration"]["createdById"],
        rec_id
    );

    let (status, _) = send_json(
        &app,
        Method::POST,
        &share_path,
        Some(&rad_token),
        Some(json!({"email": rec_email, "canEdit": false})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = send_json(
        &app,
        Method::PUT,
        &plan_path,
        Some(&rec_token),
        Some(json!({"seriesUid": "series_1", "expectedVersion": 3, "implants": []})),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn phase_8e1_case_sharing_resource_permissions_matrix() {
    let pool = setup_test_pool().await;

    let cfg = test_config();
    let app = build_router(AppState::new(cfg.clone(), Some(pool.clone())));
    let tag = Uuid::new_v4();

    let rad_email = format!("p8e1-rad-{tag}@xcore.test");
    let rec_email = format!("p8e1-rec-{tag}@xcore.test");
    let out_email = format!("p8e1-out-{tag}@xcore.test");

    let (st, rad_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({ "email": rad_email, "password": "Password123!", "full_name": "Dr. Rad" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let rad_id = rad_res["user"]["id"].as_i64().unwrap();
    let rad_token = rad_res["accessToken"].as_str().unwrap().to_string();

    let (st, rec_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({ "email": rec_email, "password": "Password123!", "full_name": "Dr. Rec" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let rec_id = rec_res["user"]["id"].as_i64().unwrap();
    let rec_token = rec_res["accessToken"].as_str().unwrap().to_string();

    let (st, out_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({ "email": out_email, "password": "Password123!", "full_name": "Dr. Out" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let out_token = out_res["accessToken"].as_str().unwrap().to_string();

    // Seed patient, study, Case A, Case B, implant plan (with nerve canal), and PDF report for Case A & Case B
    let pat_id: i64 = sqlx::query_scalar(
        "INSERT INTO xcore_patients (owner_user_id, full_name) VALUES ($1, 'Synthetic Patient') RETURNING id",
    )
    .bind(rad_id)
    .fetch_one(&pool)
    .await
    .unwrap();

    let study_id: i64 = sqlx::query_scalar(
        "INSERT INTO imaging_studies (patient_id, dentist_id, study_date, description, modality, folder_name, status) VALUES ($1, $2, CURRENT_DATE, 'CBCT 8E1', 'CBCT', $3, 'ready') RETURNING id",
    )
    .bind(pat_id)
    .bind(rad_id)
    .bind(format!("p8e1_study_{tag}"))
    .fetch_one(&pool)
    .await
    .unwrap();

    let case_a = Uuid::new_v4();
    let case_b = Uuid::new_v4();
    for (cid, title) in [(case_a, "Case A"), (case_b, "Case B")] {
        sqlx::query(
            "INSERT INTO xcore_analysis_cases (id, patient_id, created_by, title, status, conclusion) VALUES ($1, $2, $3, $4, 'FINALIZED', 'Conclusion')",
        )
        .bind(cid)
        .bind(pat_id)
        .bind(rad_id)
        .bind(title)
        .execute(&pool)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO xcore_analysis_case_items (id, case_id, study_id, series_uid, source_instance_key, viewer_type, radiograph_type, display_order) VALUES ($1, $2, $3, 'series_1', 'series:series_1:legacy', '3d', 'OTHER', 0)",
        )
        .bind(Uuid::new_v4())
        .bind(cid)
        .bind(study_id)
        .execute(&pool)
        .await
        .unwrap();
    }

    // Save implant plan + nerve canal
    let (st, _) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/x-core/studies/{study_id}/implant-plan"),
        Some(&rad_token),
        Some(json!({
            "seriesUid": "series_1",
            "expectedVersion": 0,
            "implants": [{ "id": "imp-46", "toothNumber": "46", "diameterMm": 4.1, "lengthMm": 10.0 }],
            "nerveCanals": [{ "id": "ian-right", "side": "right", "points": [[12.0, 18.0, 24.0]] }]
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // Seed synthetic PDF report files for Case A and Case B
    let report_a = Uuid::new_v4();
    let report_b = Uuid::new_v4();
    let pdf_rel = format!("reports/synthetic-{tag}.pdf");
    let pdf_abs = cfg.storage_root.join("analysis-reports").join(&pdf_rel);
    std::fs::create_dir_all(pdf_abs.parent().unwrap()).unwrap();
    std::fs::write(&pdf_abs, b"%PDF-1.4\n%synthetic\n").unwrap();

    for (rid, cid) in [(report_a, case_a), (report_b, case_b)] {
        sqlx::query(
            "INSERT INTO xcore_analysis_reports (id, case_id, version, status, created_by, storage_path, checksum, case_snapshot) VALUES ($1, $2, 1, 'FINAL', $3, $4, 'deadbeef', '{}'::jsonb)",
        )
        .bind(rid)
        .bind(cid)
        .bind(rad_id)
        .bind(&pdf_rel)
        .execute(&pool)
        .await
        .unwrap();
    }

    // T05: Owner can read everything
    let (st, _) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/studies/{study_id}"),
        Some(&rad_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let (st, _) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/studies/{study_id}/implant-plan?seriesUid=series_1"),
        Some(&rad_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let (st, _) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/analysis-cases/{case_a}/reports"),
        Some(&rad_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // T06: Outsider without grant is denied
    let (st, _) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/studies/{study_id}/implant-plan?seriesUid=series_1"),
        Some(&out_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);
    let (st, _) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/analysis-cases/{case_a}/reports"),
        Some(&out_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);

    // Helper to check matrix for recipient on Case A
    let check_matrix = |include_implant: bool, include_reports: bool| {
        let app = app.clone();
        let rad_token = rad_token.clone();
        let rec_token = rec_token.clone();
        let rec_email = rec_email.clone();
        async move {
            let (st, _) = send_json(
                &app,
                Method::POST,
                &format!("/api/v1/x-core/analysis-cases/{case_a}/shares"),
                Some(&rad_token),
                Some(json!({
                    "email": rec_email,
                    "includeImplantPlan": include_implant,
                    "includeReports": include_reports
                })),
            )
            .await;
            assert_eq!(st, StatusCode::CREATED);

            // Study access always YES
            let (st, _) = send_json(
                &app,
                Method::GET,
                &format!("/api/v1/x-core/studies/{study_id}"),
                Some(&rec_token),
                None,
            )
            .await;
            assert_eq!(st, StatusCode::OK);

            // Implant & Nerve read
            let (st, plan) = send_json(
                &app,
                Method::GET,
                &format!("/api/v1/x-core/studies/{study_id}/implant-plan?seriesUid=series_1"),
                Some(&rec_token),
                None,
            )
            .await;
            if include_implant {
                assert_eq!(st, StatusCode::OK);
                assert_eq!(plan["implants"][0]["toothNumber"], "46");
                assert_eq!(plan["nerveCanals"][0]["side"], "right");
                assert_eq!(plan["readOnly"], true);
            } else {
                assert_eq!(st, StatusCode::FORBIDDEN);
            }

            // Reports list & PDF download
            let (st, reps) = send_json(
                &app,
                Method::GET,
                &format!("/api/v1/x-core/analysis-cases/{case_a}/reports"),
                Some(&rec_token),
                None,
            )
            .await;
            assert_eq!(
                st,
                if include_reports {
                    StatusCode::OK
                } else {
                    StatusCode::FORBIDDEN
                }
            );
            if include_reports {
                assert_eq!(reps["reports"].as_array().unwrap().len(), 1);
            }

            let (st, _) = send_json(
                &app,
                Method::GET,
                &format!("/api/v1/x-core/analysis-cases/{case_a}/reports/{report_a}/pdf"),
                Some(&rec_token),
                None,
            )
            .await;
            assert_eq!(
                st,
                if include_reports {
                    StatusCode::OK
                } else {
                    StatusCode::FORBIDDEN
                }
            );

            // T15: Case detail must not leak excluded reports
            let (st, case_detail) = send_json(
                &app,
                Method::GET,
                &format!("/api/v1/x-core/analysis-cases/{case_a}"),
                Some(&rec_token),
                None,
            )
            .await;
            assert_eq!(st, StatusCode::OK);
            let detail_reports = case_detail["case"]["reports"].as_array().unwrap();
            assert_eq!(detail_reports.len(), if include_reports { 1 } else { 0 });

            // T13: Read-only recipient cannot mutate implant, case, or generate report
            let (st, _) = send_json(
                &app,
                Method::PUT,
                &format!("/api/v1/x-core/studies/{study_id}/implant-plan"),
                Some(&rec_token),
                Some(json!({ "seriesUid": "series_1", "implants": [] })),
            )
            .await;
            assert_eq!(st, StatusCode::FORBIDDEN);
            let (st, _) = send_json(
                &app,
                Method::PUT,
                &format!("/api/v1/x-core/analysis-cases/{case_a}"),
                Some(&rec_token),
                Some(json!({ "title": "Tampered" })),
            )
            .await;
            assert_eq!(st, StatusCode::FORBIDDEN);
            let (st, _) = send_json(
                &app,
                Method::POST,
                &format!("/api/v1/x-core/analysis-cases/{case_a}/reports"),
                Some(&rec_token),
                Some(json!({})),
            )
            .await;
            assert_eq!(st, StatusCode::FORBIDDEN);
        }
    };

    // T01: ON / ON
    check_matrix(true, true).await;
    // T02 & T10: ON / OFF
    check_matrix(true, false).await;
    // T03: OFF / ON
    check_matrix(false, true).await;
    // T04: OFF / OFF
    check_matrix(false, false).await;
    // T11: OFF -> ON
    check_matrix(true, true).await;

    // T12: Report permission on Case A does NOT grant report access on Case B
    let (st, _) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/analysis-cases/{case_b}/reports"),
        Some(&rec_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);
    let (st, _) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/analysis-cases/{case_b}/reports/{report_b}/pdf"),
        Some(&rec_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);

    // T09: Multiple active case shares for same study (Case B shared with implant=OFF, Case A still has implant=ON)
    let (st, _) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/x-core/analysis-cases/{case_b}/shares"),
        Some(&rad_token),
        Some(json!({ "email": rec_email, "includeImplantPlan": false, "includeReports": false })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let (st, _) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/studies/{study_id}/implant-plan?seriesUid=series_1"),
        Some(&rec_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // T07: Revoke Case A and Case B -> recipient loses access
    let (st, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/v1/x-core/analysis-cases/{case_a}/shares/{rec_id}"),
        Some(&rad_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let (st, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/v1/x-core/analysis-cases/{case_b}/shares/{rec_id}"),
        Some(&rad_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let (st, _) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/studies/{study_id}/implant-plan?seriesUid=series_1"),
        Some(&rec_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);

    // T08: Direct study share survives case share revocation
    let (st, _) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/x-core/studies/{study_id}/share"),
        Some(&rad_token),
        Some(json!({ "email": rec_email })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let (st, _) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/x-core/analysis-cases/{case_a}/shares"),
        Some(&rad_token),
        Some(json!({ "email": rec_email, "includeImplantPlan": true, "includeReports": false })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let (st, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/v1/x-core/analysis-cases/{case_a}/shares/{rec_id}"),
        Some(&rad_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let (st, _) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/studies/{study_id}/implant-plan?seriesUid=series_1"),
        Some(&rec_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
}

#[tokio::test]
async fn phase_8e1a_explicit_implant_authorization_t16_to_t22() {
    let pool = setup_test_pool().await;

    let cfg = test_config();
    let app = build_router(AppState::new(cfg, Some(pool.clone())));
    let tag = Uuid::new_v4();

    // Register clinic owner (radiologist), clinic director, and outsider
    let (st, owner_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({ "email": format!("p8e1a-owner-{tag}@xcore.test"), "password": "Password123!", "full_name": "Clinic Owner" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let owner_id = owner_res["user"]["id"].as_i64().unwrap();
    let owner_token = owner_res["accessToken"].as_str().unwrap().to_string();

    let (st, dir_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({ "email": format!("p8e1a-dir-{tag}@xcore.test"), "password": "Password123!", "full_name": "Clinic Director" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let dir_id = dir_res["user"]["id"].as_i64().unwrap();

    // Create clinic and add owner + director
    let clinic_id: i64 = sqlx::query_scalar(
        "INSERT INTO xcore_clinics (name, created_by) VALUES ($1, $2) RETURNING id",
    )
    .bind(format!("Clinic {tag}"))
    .bind(owner_id)
    .fetch_one(&pool)
    .await
    .unwrap();

    sqlx::query("INSERT INTO xcore_clinic_members (clinic_id, user_id, role, is_active) VALUES ($1, $2, 'clinic_owner', TRUE), ($1, $3, 'clinical_director', TRUE)")
        .bind(clinic_id)
        .bind(owner_id)
        .bind(dir_id)
        .execute(&pool)
        .await
        .unwrap();

    // Re-login director so JWT carries active clinic membership
    let (st, dir_login) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/login",
        None,
        Some(json!({ "email": format!("p8e1a-dir-{tag}@xcore.test"), "password": "Password123!" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let dir_token = dir_login["accessToken"].as_str().unwrap().to_string();

    let (st, out_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({ "email": format!("p8e1a-out-{tag}@xcore.test"), "password": "Password123!", "full_name": "Outsider" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let out_id = out_res["user"]["id"].as_i64().unwrap();
    let out_token = out_res["accessToken"].as_str().unwrap().to_string();

    // Seed patient, study (with clinic_id), case, and implant plan (with nerve canal)
    let pat_id: i64 = sqlx::query_scalar(
        "INSERT INTO xcore_patients (owner_user_id, clinic_id, full_name) VALUES ($1, $2, 'Synthetic 8E1A') RETURNING id",
    )
    .bind(owner_id)
    .bind(clinic_id)
    .fetch_one(&pool)
    .await
    .unwrap();

    let study_id: i64 = sqlx::query_scalar(
        "INSERT INTO imaging_studies (patient_id, dentist_id, clinic_id, study_date, description, modality, folder_name, status) VALUES ($1, $2, $3, CURRENT_DATE, 'CBCT 8E1A', 'CBCT', $4, 'ready') RETURNING id",
    )
    .bind(pat_id)
    .bind(owner_id)
    .bind(clinic_id)
    .bind(format!("p8e1a_study_{tag}"))
    .fetch_one(&pool)
    .await
    .unwrap();

    let case_id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO xcore_analysis_cases (id, patient_id, created_by, title, status) VALUES ($1, $2, $3, 'Case 8E1A', 'FINALIZED')",
    )
    .bind(case_id)
    .bind(pat_id)
    .bind(owner_id)
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO xcore_analysis_case_items (id, case_id, study_id, series_uid, source_instance_key, viewer_type, radiograph_type, display_order) VALUES ($1, $2, $3, 'series_1', 'series:series_1:legacy', '3d', 'OTHER', 0)",
    )
    .bind(Uuid::new_v4())
    .bind(case_id)
    .bind(study_id)
    .execute(&pool)
    .await
    .unwrap();

    let (st, _) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/x-core/studies/{study_id}/implant-plan"),
        Some(&owner_token),
        Some(json!({
            "seriesUid": "series_1",
            "expectedVersion": 0,
            "implants": [{ "id": "imp-16", "toothNumber": "16", "diameterMm": 4.0, "lengthMm": 10.0 }],
            "nerveCanals": [{ "id": "ian-left", "side": "left", "points": [[5.0, 10.0, 15.0]] }]
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // T22: User without any valid implant grant is denied by default
    let (st, _) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/studies/{study_id}/implant-plan?seriesUid=series_1"),
        Some(&out_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);

    // T16: Even if a case_bundle row exists in study_dentist_shares without an active include_implant_plan=TRUE case share,
    // implant access MUST be denied.
    sqlx::query(
        "INSERT INTO study_dentist_shares (study_id, owner_dentist_id, recipient_dentist_id, created_by, source) VALUES ($1, $2, $3, $2, 'case_bundle')",
    )
    .bind(study_id)
    .bind(owner_id)
    .bind(out_id)
    .execute(&pool)
    .await
    .unwrap();
    let (st, _) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/studies/{study_id}/implant-plan?seriesUid=series_1"),
        Some(&out_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);

    // T17: Independent clinic role (clinical_director) retains implant access even if a restricted case share (include_implant_plan=FALSE) exists
    let (st, _) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/x-core/analysis-cases/{case_id}/shares"),
        Some(&owner_token),
        Some(json!({ "recipientDentistId": dir_id, "includeImplantPlan": false, "includeReports": false })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let (st, dir_plan) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/studies/{study_id}/implant-plan?seriesUid=series_1"),
        Some(&dir_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(dir_plan["implants"][0]["toothNumber"], "16");

    // T19: Deactivating clinic membership removes independent clinic grant; restricted case share still denies implant
    sqlx::query(
        "UPDATE xcore_clinic_members SET is_active = FALSE WHERE clinic_id = $1 AND user_id = $2",
    )
    .bind(clinic_id)
    .bind(dir_id)
    .execute(&pool)
    .await
    .unwrap();
    let (st, dir_relogin) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/login",
        None,
        Some(json!({ "email": format!("p8e1a-dir-{tag}@xcore.test"), "password": "Password123!" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let dir_inactive_token = dir_relogin["accessToken"].as_str().unwrap().to_string();
    let (st, _) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/studies/{study_id}/implant-plan?seriesUid=series_1"),
        Some(&dir_inactive_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);

    // T18: Independent DPJP assignment grants implant read access per domain policy
    sqlx::query(
        "INSERT INTO student_supervisor_approvals (student_user_id, supervisor_dentist_id, patient_id, study_id, status) VALUES ($1, $2, $3, $4, 'pending')",
    )
    .bind(owner_id)
    .bind(out_id)
    .bind(pat_id)
    .bind(study_id)
    .execute(&pool)
    .await
    .unwrap();
    let (st, dpjp_plan) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/studies/{study_id}/implant-plan?seriesUid=series_1"),
        Some(&out_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(dpjp_plan["nerveCanals"][0]["side"], "left");

    // T20 & T21: Remove DPJP assignment, then test overlapping case share updates (ON -> OFF)
    sqlx::query("DELETE FROM student_supervisor_approvals WHERE student_user_id = $1 AND supervisor_dentist_id = $2")
        .bind(owner_id)
        .bind(out_id)
        .execute(&pool)
        .await
        .unwrap();
    let (st, _) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/x-core/analysis-cases/{case_id}/shares"),
        Some(&owner_token),
        Some(json!({ "recipientDentistId": out_id, "includeImplantPlan": true, "includeReports": false })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let (st, _) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/studies/{study_id}/implant-plan?seriesUid=series_1"),
        Some(&out_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, _) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/x-core/analysis-cases/{case_id}/shares"),
        Some(&owner_token),
        Some(json!({ "recipientDentistId": out_id, "includeImplantPlan": false, "includeReports": false })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let (st, _) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/studies/{study_id}/implant-plan?seriesUid=series_1"),
        Some(&out_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn phase_8e2_atomic_optimistic_concurrency_t23_to_t40() {
    let pool = setup_test_pool().await;

    let app = build_router(AppState::new(test_config(), Some(pool.clone())));
    let tag = Uuid::new_v4();

    let (st, owner_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({ "email": format!("p8e2-owner-{tag}@xcore.test"), "password": "Password123!", "full_name": "Dr. 8E2" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let owner_id = owner_res["user"]["id"].as_i64().unwrap();
    let owner_token = owner_res["accessToken"].as_str().unwrap().to_string();

    let (st, rec_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({ "email": format!("p8e2-rec-{tag}@xcore.test"), "password": "Password123!", "full_name": "Dr. Rec 8E2" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let rec_token = rec_res["accessToken"].as_str().unwrap().to_string();

    let pat_id: i64 = sqlx::query_scalar(
        "INSERT INTO xcore_patients (owner_user_id, full_name) VALUES ($1, 'Synthetic 8E2') RETURNING id",
    )
    .bind(owner_id)
    .fetch_one(&pool)
    .await
    .unwrap();

    let study_1: i64 = sqlx::query_scalar(
        "INSERT INTO imaging_studies (patient_id, dentist_id, study_date, description, modality, folder_name, status) VALUES ($1, $2, CURRENT_DATE, 'CBCT 8E2-1', 'CBCT', $3, 'ready') RETURNING id",
    )
    .bind(pat_id)
    .bind(owner_id)
    .bind(format!("p8e2_s1_{tag}"))
    .fetch_one(&pool)
    .await
    .unwrap();

    let study_2: i64 = sqlx::query_scalar(
        "INSERT INTO imaging_studies (patient_id, dentist_id, study_date, description, modality, folder_name, status) VALUES ($1, $2, CURRENT_DATE, 'CBCT 8E2-2', 'CBCT', $3, 'ready') RETURNING id",
    )
    .bind(pat_id)
    .bind(owner_id)
    .bind(format!("p8e2_s2_{tag}"))
    .fetch_one(&pool)
    .await
    .unwrap();

    // T27: Missing expectedVersion -> 428 Precondition Required
    let (st, _) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/x-core/studies/{study_1}/implant-plan"),
        Some(&owner_token),
        Some(json!({ "seriesUid": "s1", "implants": [] })),
    )
    .await;
    assert_eq!(st, StatusCode::PRECONDITION_REQUIRED);

    // T28: Negative expectedVersion -> 400 Bad Request
    let (st, _) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/x-core/studies/{study_1}/implant-plan"),
        Some(&owner_token),
        Some(json!({ "seriesUid": "s1", "expectedVersion": -1, "implants": [] })),
    )
    .await;
    assert_eq!(st, StatusCode::BAD_REQUEST);

    // T40: Nonexistent resource with expectedVersion > 0 -> 409 Conflict
    let (st, _) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/x-core/studies/{study_1}/implant-plan"),
        Some(&owner_token),
        Some(json!({ "seriesUid": "s1", "expectedVersion": 1, "implants": [] })),
    )
    .await;
    assert_eq!(st, StatusCode::CONFLICT);

    // T29: Concurrent first creation (two requests with expectedVersion = 0)
    let barrier = std::sync::Arc::new(tokio::sync::Barrier::new(2));
    let b1 = barrier.clone();
    let b2 = barrier.clone();
    let app1 = app.clone();
    let app2 = app.clone();
    let tok1 = owner_token.clone();
    let tok2 = owner_token.clone();
    let (r1, r2) = tokio::join!(
        async move {
            b1.wait().await;
            send_json(
                &app1,
                Method::PUT,
                &format!("/api/v1/x-core/studies/{study_1}/implant-plan"),
                Some(&tok1),
                Some(json!({ "seriesUid": "s1", "expectedVersion": 0, "implants": [{ "id": "first-a" }], "nerveCanals": [{ "id": "n-a" }] })),
            )
            .await
        },
        async move {
            b2.wait().await;
            send_json(
                &app2,
                Method::PUT,
                &format!("/api/v1/x-core/studies/{study_1}/implant-plan"),
                Some(&tok2),
                Some(json!({ "seriesUid": "s1", "expectedVersion": 0, "implants": [{ "id": "first-b" }], "nerveCanals": [{ "id": "n-b" }] })),
            )
            .await
        }
    );
    let statuses = [r1.0, r2.0];
    assert!(
        statuses.contains(&StatusCode::OK),
        "one must succeed: {statuses:?}"
    );
    assert!(
        statuses.contains(&StatusCode::CONFLICT),
        "one must 409: {statuses:?}"
    );

    // T23/T24/T25/T26: Normal update, stale, future
    let (st, v2) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/x-core/studies/{study_1}/implant-plan"),
        Some(&owner_token),
        Some(json!({ "seriesUid": "s1", "expectedVersion": 1, "implants": [{ "id": "v2" }], "nerveCanals": [{ "id": "nv2" }] })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(v2["version"], 2);

    let (st, _) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/x-core/studies/{study_1}/implant-plan"),
        Some(&owner_token),
        Some(json!({ "seriesUid": "s1", "expectedVersion": 1, "implants": [] })),
    )
    .await;
    assert_eq!(st, StatusCode::CONFLICT);

    let (st, _) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/x-core/studies/{study_1}/implant-plan"),
        Some(&owner_token),
        Some(json!({ "seriesUid": "s1", "expectedVersion": 99, "implants": [] })),
    )
    .await;
    assert_eq!(st, StatusCode::CONFLICT);

    // T32 & T33: Partial updates preserve the omitted field
    let (st, v3) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/x-core/studies/{study_1}/implant-plan"),
        Some(&owner_token),
        Some(json!({ "seriesUid": "s1", "expectedVersion": 2, "implants": [{ "id": "v3" }] })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(v3["version"], 3);
    assert_eq!(v3["nerveCanals"][0]["id"], "nv2");

    let (st, v4) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/x-core/studies/{study_1}/implant-plan"),
        Some(&owner_token),
        Some(json!({ "seriesUid": "s1", "expectedVersion": 3, "nerveCanals": [{ "id": "nv4" }] })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(v4["version"], 4);
    assert_eq!(v4["implants"][0]["id"], "v3");

    // T34: Explicit empty array overwrites
    let (st, v5) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/x-core/studies/{study_1}/implant-plan"),
        Some(&owner_token),
        Some(json!({ "seriesUid": "s1", "expectedVersion": 4, "implants": [] })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(v5["implants"], json!([]));

    // T35 & T36: Different series & different study are independent
    let (st, _) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/x-core/studies/{study_1}/implant-plan"),
        Some(&owner_token),
        Some(json!({ "seriesUid": "s2", "expectedVersion": 0, "implants": [{ "id": "s2-1" }] })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let (st, _) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/x-core/studies/{study_2}/implant-plan"),
        Some(&owner_token),
        Some(json!({ "seriesUid": "s1", "expectedVersion": 0, "implants": [{ "id": "st2-1" }] })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // T37: Read-only recipient write denied
    let (st, _) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/x-core/studies/{study_1}/implant-plan"),
        Some(&rec_token),
        Some(json!({ "seriesUid": "s1", "expectedVersion": 5, "implants": [] })),
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);

    // T30, T31, T38, T39: 20-round concurrent update stress test
    let mut current_ver = 5i32;
    for round in 0..20 {
        let bar = std::sync::Arc::new(tokio::sync::Barrier::new(2));
        let b1 = bar.clone();
        let b2 = bar.clone();
        let app1 = app.clone();
        let app2 = app.clone();
        let tok1 = owner_token.clone();
        let tok2 = owner_token.clone();
        let p1 = json!({ "seriesUid": "s1", "expectedVersion": current_ver, "implants": [{ "id": format!("r{round}-a") }], "nerveCanals": [{ "id": format!("n{round}-a") }] });
        let p2 = json!({ "seriesUid": "s1", "expectedVersion": current_ver, "implants": [{ "id": format!("r{round}-b") }], "nerveCanals": [{ "id": format!("n{round}-b") }] });
        let (a, b) = tokio::join!(
            async move {
                b1.wait().await;
                send_json(
                    &app1,
                    Method::PUT,
                    &format!("/api/v1/x-core/studies/{study_1}/implant-plan"),
                    Some(&tok1),
                    Some(p1),
                )
                .await
            },
            async move {
                b2.wait().await;
                send_json(
                    &app2,
                    Method::PUT,
                    &format!("/api/v1/x-core/studies/{study_1}/implant-plan"),
                    Some(&tok2),
                    Some(p2),
                )
                .await
            }
        );
        let round_statuses = [a.0, b.0];
        assert!(
            round_statuses.contains(&StatusCode::OK),
            "round {round} missing OK: {round_statuses:?}"
        );
        assert!(
            round_statuses.contains(&StatusCode::CONFLICT),
            "round {round} missing 409: {round_statuses:?}"
        );
        current_ver += 1;
    }

    let db_ver: i32 = sqlx::query_scalar(
        "SELECT version FROM study_implant_plans WHERE study_id = $1 AND series_uid = 's1'",
    )
    .bind(study_1)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(db_ver, 25);
}

#[tokio::test]
async fn phase_9b_academic_validation_duplicates_rejection_and_snapshots() {
    let pool = setup_test_pool().await;
    let app = build_router(AppState::new(test_config(), Some(pool.clone())));
    let tag = Uuid::new_v4();

    let (st, stu_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({
            "email": format!("p9b-stu-{tag}@xcore.test"),
            "password": "Password123!",
            "full_name": "Student 9B"
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let stu_id = stu_res["user"]["id"].as_i64().unwrap();
    sqlx::query("UPDATE xcore_users SET roles = ARRAY['student']::TEXT[] WHERE id = $1")
        .bind(stu_id)
        .execute(&pool)
        .await
        .unwrap();
    let (_, stu_login) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/login",
        None,
        Some(json!({
            "email": format!("p9b-stu-{tag}@xcore.test"),
            "password": "Password123!"
        })),
    )
    .await;
    let stu_tok = stu_login["accessToken"].as_str().unwrap().to_string();

    let (_, dpjp_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({
            "email": format!("p9b-dpjp-{tag}@xcore.test"),
            "password": "Password123!",
            "full_name": "Dr. DPJP 9B"
        })),
    )
    .await;
    let dpjp_id = dpjp_res["user"]["id"].as_i64().unwrap();
    let dpjp_tok = dpjp_res["accessToken"].as_str().unwrap().to_string();

    // Two patients, two studies, two cases for mismatch & separate reject fixture
    let pat_1: i64 = sqlx::query_scalar(
        "INSERT INTO xcore_patients (owner_user_id, full_name) VALUES ($1, 'P9B Pat 1') RETURNING id",
    )
    .bind(stu_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    let pat_2: i64 = sqlx::query_scalar(
        "INSERT INTO xcore_patients (owner_user_id, full_name) VALUES ($1, 'P9B Pat 2') RETURNING id",
    )
    .bind(stu_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    let study_1: i64 = sqlx::query_scalar(
        "INSERT INTO imaging_studies (patient_id, dentist_id, study_date, description, modality, folder_name, status) VALUES ($1, $2, CURRENT_DATE, 'S1', 'CBCT', $3, 'ready') RETURNING id",
    )
    .bind(pat_1)
    .bind(stu_id)
    .bind(format!("p9b_s1_{tag}"))
    .fetch_one(&pool)
    .await
    .unwrap();
    let study_2: i64 = sqlx::query_scalar(
        "INSERT INTO imaging_studies (patient_id, dentist_id, study_date, description, modality, folder_name, status) VALUES ($1, $2, CURRENT_DATE, 'S2', 'CBCT', $3, 'ready') RETURNING id",
    )
    .bind(pat_2)
    .bind(stu_id)
    .bind(format!("p9b_s2_{tag}"))
    .fetch_one(&pool)
    .await
    .unwrap();

    let case_1 = Uuid::new_v4();
    let case_2 = Uuid::new_v4();
    sqlx::query("INSERT INTO xcore_analysis_cases (id, patient_id, created_by, title, status) VALUES ($1, $2, $3, 'C1', 'DRAFT')")
        .bind(case_1).bind(pat_1).bind(stu_id).execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO xcore_analysis_case_items (id, case_id, study_id, series_uid, source_instance_key, viewer_type, radiograph_type, display_order) VALUES (gen_random_uuid(), $1, $2, 'ser_1', 'series:ser_1:legacy', '3d', 'OTHER', 0)")
        .bind(case_1).bind(study_1).execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO xcore_analysis_cases (id, patient_id, created_by, title, status) VALUES ($1, $2, $3, 'C2', 'DRAFT')")
        .bind(case_2).bind(pat_2).bind(stu_id).execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO xcore_analysis_case_items (id, case_id, study_id, series_uid, source_instance_key, viewer_type, radiograph_type, display_order) VALUES (gen_random_uuid(), $1, $2, 'ser_2', 'series:ser_2:legacy', '3d', 'OTHER', 0)")
        .bind(case_2).bind(study_2).execute(&pool).await.unwrap();

    // B26: patient-study mismatch & patient-case mismatch rejected
    let (st, err) = send_json(
        &app,
        Method::POST,
        "/api/v1/student-supervisors",
        Some(&stu_tok),
        Some(json!({ "supervisorDentistId": dpjp_id, "patientId": pat_2, "studyId": study_1 })),
    )
    .await;
    assert_eq!(st, StatusCode::BAD_REQUEST, "mismatch should fail: {err}");

    let (st, err) = send_json(
        &app,
        Method::POST,
        "/api/v1/student-supervisors",
        Some(&stu_tok),
        Some(json!({ "supervisorDentistId": dpjp_id, "patientId": pat_1, "studyId": study_1, "analysisCaseId": case_2 })),
    )
    .await;
    assert_eq!(
        st,
        StatusCode::BAD_REQUEST,
        "case mismatch should fail: {err}"
    );

    // Seed initial implant plan v1 before submit so snapshot records it
    let (st, _) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/x-core/studies/{study_1}/implant-plan"),
        Some(&stu_tok),
        Some(json!({ "seriesUid": "ser_1", "expectedVersion": 0, "implants": [{ "id": "i1" }], "nerveCanals": [] })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // B06: Concurrent double-submit -> exactly one 201 and one 409
    let submit_body = json!({
        "supervisorDentistId": dpjp_id,
        "patientId": pat_1,
        "studyId": study_1,
        "note": "Concurrent submit"
    });
    let (r1, r2) = tokio::join!(
        send_json(
            &app,
            Method::POST,
            "/api/v1/student-supervisors",
            Some(&stu_tok),
            Some(submit_body.clone())
        ),
        send_json(
            &app,
            Method::POST,
            "/api/v1/student-supervisors",
            Some(&stu_tok),
            Some(submit_body)
        ),
    );
    let ((ok_st, ok_body), (dup_st, _)) = if r1.0 == StatusCode::CREATED {
        (r1, r2)
    } else {
        (r2, r1)
    };
    assert_eq!(ok_st, StatusCode::CREATED);
    assert_eq!(dup_st, StatusCode::CONFLICT);
    let approval_1 = ok_body["assignment"]["id"].as_i64().unwrap();
    assert_eq!(
        ok_body["assignment"]["decisionHistory"][0]["resourceSnapshot"]["implantPlanVersion"],
        1
    );

    // DPJP can read case_1 via study_1 even though analysis_case_id was NULL at submit time
    let (st, case_read) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/analysis-cases/{case_1}"),
        Some(&dpjp_tok),
        None,
    )
    .await;
    assert_eq!(
        st,
        StatusCode::OK,
        "DPJP should read study-linked case: {case_read}"
    );
    let (st, case_list) = send_json(
        &app,
        Method::GET,
        "/api/v1/x-core/analysis-cases",
        Some(&dpjp_tok),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert!(case_list["cases"]
        .as_array()
        .unwrap()
        .iter()
        .any(|c| c["id"] == case_1.to_string()));

    // B21: Student self-approval denied
    let (st, _) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/student-approvals/{approval_1}/decision"),
        Some(&stu_tok),
        Some(json!({ "decision": "approve" })),
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);

    // B13: Empty revision note rejected with 400
    let (st, _) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/student-approvals/{approval_1}/decision"),
        Some(&dpjp_tok),
        Some(json!({ "decision": "request_revision", "note": "   " })),
    )
    .await;
    assert_eq!(st, StatusCode::BAD_REQUEST);

    // Revision requested with valid note, then resubmit rejects mismatched case_2
    let (st, _) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/student-approvals/{approval_1}/decision"),
        Some(&dpjp_tok),
        Some(json!({ "decision": "request_revision", "note": "Fix position" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, _) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/student-approvals/{approval_1}/resubmit"),
        Some(&stu_tok),
        Some(json!({ "analysisCaseId": case_2, "note": "Wrong case" })),
    )
    .await;
    assert_eq!(st, StatusCode::BAD_REQUEST);

    // Bump implant plan to v2, then resubmit -> resourceSnapshot captures v2
    let (st, _) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/x-core/studies/{study_1}/implant-plan"),
        Some(&stu_tok),
        Some(json!({ "seriesUid": "ser_1", "expectedVersion": 1, "implants": [{ "id": "i1" }, { "id": "i2" }], "nerveCanals": [] })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, resub) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/student-approvals/{approval_1}/resubmit"),
        Some(&stu_tok),
        Some(json!({ "analysisCaseId": case_1, "note": "Updated to v2" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(resub["approval"]["submissionVersion"], 2);
    let hist = resub["approval"]["decisionHistory"].as_array().unwrap();
    assert_eq!(
        hist.last().unwrap()["resourceSnapshot"]["implantPlanVersion"],
        2
    );

    // B19: Separate rejection flow & final lock
    let (st, sub2) = send_json(
        &app,
        Method::POST,
        "/api/v1/student-supervisors",
        Some(&stu_tok),
        Some(json!({ "supervisorDentistId": dpjp_id, "patientId": pat_2, "studyId": study_2, "analysisCaseId": case_2 })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let approval_2 = sub2["assignment"]["id"].as_i64().unwrap();

    let (st, rej) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/student-approvals/{approval_2}/decision"),
        Some(&dpjp_tok),
        Some(json!({ "decision": "reject", "note": "Not acceptable" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(rej["approval"]["status"], "rejected");

    let (st, _) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/student-approvals/{approval_2}/decision"),
        Some(&dpjp_tok),
        Some(json!({ "decision": "approve" })),
    )
    .await;
    assert_eq!(st, StatusCode::CONFLICT);
    let (st, _) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/student-approvals/{approval_2}/resubmit"),
        Some(&stu_tok),
        Some(json!({ "note": "Try resubmit rejected" })),
    )
    .await;
    assert_eq!(st, StatusCode::CONFLICT);
}

#[tokio::test]
async fn phase_9c_clinical_sharing_consistency_permission_update_and_cross_clinic() {
    let pool = setup_test_pool().await;
    let app = build_router(AppState::new(test_config(), Some(pool.clone())));
    let tag = Uuid::new_v4();

    // Register rad (clinic A), rec (clinic B — cross-clinic), outsider
    let rad_email = format!("p9c-rad-{tag}@xcore.test");
    let rec_email = format!("p9c-rec-{tag}@xcore.test");
    let (_, rad_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({ "email": rad_email, "password": "Password123!", "full_name": "Dr. Rad 9C" })),
    )
    .await;
    let rad_id = rad_res["user"]["id"].as_i64().unwrap();
    let rad_tok = rad_res["accessToken"].as_str().unwrap().to_string();

    let (_, rec_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({ "email": rec_email, "password": "Password123!", "full_name": "Dr. Rec 9C" })),
    )
    .await;
    let rec_id = rec_res["user"]["id"].as_i64().unwrap();
    let rec_tok = rec_res["accessToken"].as_str().unwrap().to_string();

    // Invalid recipient email rejected
    let clinic_a: i64 = sqlx::query_scalar(
        "INSERT INTO xcore_clinics (name, created_by) VALUES ('Clinic A 9C', $1) RETURNING id",
    )
    .bind(rad_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    let clinic_b: i64 = sqlx::query_scalar(
        "INSERT INTO xcore_clinics (name, created_by) VALUES ('Clinic B 9C', $1) RETURNING id",
    )
    .bind(rec_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    sqlx::query("INSERT INTO xcore_clinic_members (clinic_id, user_id, role, is_active) VALUES ($1, $2, 'dentist', TRUE), ($3, $4, 'dentist', TRUE)")
        .bind(clinic_a).bind(rad_id).bind(clinic_b).bind(rec_id).execute(&pool).await.unwrap();

    let pat_id: i64 = sqlx::query_scalar(
        "INSERT INTO xcore_patients (owner_user_id, clinic_id, full_name) VALUES ($1, $2, 'Pat 9C') RETURNING id",
    )
    .bind(rad_id)
    .bind(clinic_a)
    .fetch_one(&pool)
    .await
    .unwrap();
    let study_id: i64 = sqlx::query_scalar(
        "INSERT INTO imaging_studies (patient_id, dentist_id, clinic_id, study_date, description, modality, folder_name, status) VALUES ($1, $2, $3, CURRENT_DATE, 'CBCT 9C', 'CBCT', $4, 'ready') RETURNING id",
    )
    .bind(pat_id)
    .bind(rad_id)
    .bind(clinic_a)
    .bind(format!("p9c_study_{tag}"))
    .fetch_one(&pool)
    .await
    .unwrap();
    let case_id = Uuid::new_v4();
    sqlx::query("INSERT INTO xcore_analysis_cases (id, patient_id, created_by, title, status, conclusion) VALUES ($1, $2, $3, 'Case 9C', 'FINALIZED', 'Conclusion 9C')")
        .bind(case_id).bind(pat_id).bind(rad_id).execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO xcore_analysis_case_items (id, case_id, study_id, series_uid, source_instance_key, viewer_type, radiograph_type, display_order) VALUES (gen_random_uuid(), $1, $2, 'ser_9c', 'series:ser_9c:legacy', '3d', 'OTHER', 0)")
        .bind(case_id).bind(study_id).execute(&pool).await.unwrap();

    // Seed report row metadata directly for report_count privacy assertion
    let rep_id = Uuid::new_v4();
    sqlx::query("INSERT INTO xcore_analysis_reports (id, case_id, version, status, storage_path, checksum, case_snapshot, created_by) VALUES ($1, $2, 1, 'DRAFT', 'nonexistent.pdf', 'abc', '{}'::jsonb, $3)")
        .bind(rep_id).bind(case_id).bind(rad_id).execute(&pool).await.unwrap();

    // Seed implant + nerve plan
    let implants =
        json!([{ "id": "imp-9c", "diameterMm": 4.1, "lengthMm": 10.0, "position": [1, 2, 3] }]);
    let nerves = json!([{ "id": "ian-left", "points": [[1, 2, 3], [4, 5, 6]] }]);
    let (st, owner_plan) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/x-core/studies/{study_id}/implant-plan"),
        Some(&rad_tok),
        Some(json!({ "seriesUid": "ser_9c", "expectedVersion": 0, "implants": implants, "nerveCanals": nerves })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // Invalid recipient rejected
    let (st, _) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/x-core/analysis-cases/{case_id}/shares"),
        Some(&rad_tok),
        Some(json!({ "email": "missing-9c@xcore.test", "includeImplantPlan": true, "includeReports": true })),
    )
    .await;
    assert_eq!(st, StatusCode::NOT_FOUND);

    // Cross-clinic email share with ON/ON
    let (st, _) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/x-core/analysis-cases/{case_id}/shares"),
        Some(&rad_tok),
        Some(json!({ "email": rec_email, "includeImplantPlan": true, "includeReports": true, "note": "Mohon evaluasi" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);

    let (st, list_body) = send_json(
        &app,
        Method::GET,
        "/api/v1/x-core/analysis-cases",
        Some(&rec_tok),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let shared_entry = list_body["cases"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["id"] == case_id.to_string())
        .unwrap();
    assert_eq!(shared_entry["creator_name"], "Dr. Rad 9C");
    assert_eq!(shared_entry["creator_email"], rad_email);
    assert_eq!(shared_entry["shared_include_implant_plan"], true);
    assert_eq!(shared_entry["shared_include_reports"], true);
    assert_eq!(shared_entry["report_count"], 1);

    let (st, rec_plan) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/studies/{study_id}/implant-plan?seriesUid=ser_9c"),
        Some(&rec_tok),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(rec_plan["implants"], owner_plan["implants"]);
    assert_eq!(rec_plan["nerveCanals"], owner_plan["nerveCanals"]);
    assert_eq!(rec_plan["readOnly"], true);

    // Owner updates permission ON/ON -> ON/OFF: report_count becomes 0 and reports denied (403)
    let (st, _) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/x-core/analysis-cases/{case_id}/shares"),
        Some(&rad_tok),
        Some(json!({ "recipientDentistId": rec_id, "includeImplantPlan": true, "includeReports": false })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);

    let (st, list_body) = send_json(
        &app,
        Method::GET,
        "/api/v1/x-core/analysis-cases",
        Some(&rec_tok),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let shared_entry = list_body["cases"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["id"] == case_id.to_string())
        .unwrap();
    assert_eq!(shared_entry["shared_include_reports"], false);
    assert_eq!(shared_entry["report_count"], 0);
    let (st, _) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/analysis-cases/{case_id}/reports"),
        Some(&rec_tok),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);

    // Revoke -> recipient loses case, study, and implant access
    let (st, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/v1/x-core/analysis-cases/{case_id}/shares/{rec_id}"),
        Some(&rad_tok),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let (st, _) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/analysis-cases/{case_id}"),
        Some(&rec_tok),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);
    let (st, _) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/studies/{study_id}/implant-plan?seriesUid=ser_9c"),
        Some(&rec_tok),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);
}
