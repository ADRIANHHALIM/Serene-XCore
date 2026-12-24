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
        panic!("DATABASE_URL must be set for mandatory PostgreSQL integration tests")
    });
    let pool = PgPoolOptions::new()
        .max_connections(10)
        .connect(&url)
        .await
        .expect("connect postgres");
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
        jwt_secret: "phase9-auth-test-secret".to_string(),
        storage_root: PathBuf::from("./target/test_storage_phase9_auth"),
        frontend_dist_dir: Some(PathBuf::from("./frontend/dist")),
        allowed_origins: vec![],
        embed_frame_ancestors: String::new(),
    }
}

async fn register_dentist(app: &axum::Router, email: &str, name: &str) -> (i64, String) {
    let (st, body) = send_json(
        app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({ "email": email, "password": "Password123!", "full_name": name })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    (
        body["user"]["id"].as_i64().unwrap(),
        body["accessToken"].as_str().unwrap().to_string(),
    )
}

#[tokio::test]
async fn phase_9d_case_bundle_readonly_owner_annotation_protection_multi_grant_and_active_session()
{
    let pool = setup_test_pool().await;
    let app = build_router(AppState::new(test_config(), Some(pool.clone())));
    let tag = Uuid::new_v4();

    let (owner_id, owner_tok) =
        register_dentist(&app, &format!("p9d-own-{tag}@xcore.test"), "Owner 9D").await;
    let rec_email = format!("p9d-rec-{tag}@xcore.test");
    let (rec_id, rec_tok) = register_dentist(&app, &rec_email, "Recipient 9D").await;
    let direct_email = format!("p9d-dir-{tag}@xcore.test");
    let (direct_id, direct_tok) = register_dentist(&app, &direct_email, "DirectPeer 9D").await;
    let (admin_id, admin_tok) =
        register_dentist(&app, &format!("p9d-adm-{tag}@xcore.test"), "Director 9D").await;
    let (_, out_tok) =
        register_dentist(&app, &format!("p9d-out-{tag}@xcore.test"), "Outsider 9D").await;

    let clinic_id: i64 = sqlx::query_scalar(
        "INSERT INTO xcore_clinics (name, created_by) VALUES ('Clinic 9D', $1) RETURNING id",
    )
    .bind(owner_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    sqlx::query("INSERT INTO xcore_clinic_members (clinic_id, user_id, role, is_active) VALUES ($1, $2, 'dentist', TRUE), ($1, $3, 'clinical_director', TRUE)")
        .bind(clinic_id).bind(owner_id).bind(admin_id).execute(&pool).await.unwrap();

    let pat_id: i64 = sqlx::query_scalar(
        "INSERT INTO xcore_patients (owner_user_id, clinic_id, full_name) VALUES ($1, $2, 'Pat 9D') RETURNING id",
    )
    .bind(owner_id)
    .bind(clinic_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    let study_1: i64 = sqlx::query_scalar(
        "INSERT INTO imaging_studies (patient_id, dentist_id, clinic_id, study_date, description, modality, folder_name, status) VALUES ($1, $2, $3, CURRENT_DATE, 'S1', 'CBCT', $4, 'ready') RETURNING id",
    )
    .bind(pat_id).bind(owner_id).bind(clinic_id).bind(format!("p9d_s1_{tag}")).fetch_one(&pool).await.unwrap();
    let study_2: i64 = sqlx::query_scalar(
        "INSERT INTO imaging_studies (patient_id, dentist_id, clinic_id, study_date, description, modality, folder_name, status) VALUES ($1, $2, $3, CURRENT_DATE, 'S2', 'CBCT', $4, 'ready') RETURNING id",
    )
    .bind(pat_id).bind(owner_id).bind(clinic_id).bind(format!("p9d_s2_{tag}")).fetch_one(&pool).await.unwrap();

    // Two cases referencing study_1 (multi-grant isolation)
    let case_1 = Uuid::new_v4();
    let case_2 = Uuid::new_v4();
    for (cid, title) in [(case_1, "Case 1"), (case_2, "Case 2")] {
        sqlx::query("INSERT INTO xcore_analysis_cases (id, patient_id, created_by, title, status) VALUES ($1, $2, $3, $4, 'FINALIZED')")
            .bind(cid).bind(pat_id).bind(owner_id).bind(title).execute(&pool).await.unwrap();
        sqlx::query("INSERT INTO xcore_analysis_case_items (id, case_id, study_id, series_uid, source_instance_key, viewer_type, radiograph_type, display_order) VALUES (gen_random_uuid(), $1, $2, 'ser_1', 'series:ser_1:legacy', '3d', 'OTHER', 0)")
            .bind(cid).bind(study_1).execute(&pool).await.unwrap();
    }

    // Seed report row on case_1
    let rep_1 = Uuid::new_v4();
    sqlx::query("INSERT INTO xcore_analysis_reports (id, case_id, version, status, storage_path, checksum, case_snapshot, created_by) VALUES ($1, $2, 1, 'DRAFT', 'missing.pdf', 'chk', '{}'::jsonb, $3)")
        .bind(rep_1).bind(case_1).bind(owner_id).execute(&pool).await.unwrap();

    // Owner creates an annotation & snapshot on study_1
    let owner_ann_id = format!("owner-ann-{tag}");
    let (st, ann_err) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/x-core/studies/{study_1}/annotations"),
        Some(&owner_tok),
        Some(json!({
            "series_uid": "ser_1",
            "viewer_type": "2d",
            "annotations": [{
                "id": owner_ann_id,
                "type": "arrow",
                "coordinates": { "start": { "x": 0.1, "y": 0.2 }, "end": { "x": 0.4, "y": 0.5 } },
                "label": "Owner Finding",
                "metadata": { "tooth_number": "36", "finding_type": "caries", "severity": "S2", "source_width": 1024, "source_height": 768 }
            }],
            "deletedAnnotationIds": []
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK, "owner ann failed: {ann_err}");

    let (st, snap_body) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/x-core/studies/{study_1}/annotation-snapshots"),
        Some(&owner_tok),
        Some(json!({ "seriesUid": "ser_1", "note": "Owner Snap", "annotations": [] })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let snap_id = snap_body["snapshot"]["id"].as_str().unwrap().to_string();

    // Owner shares case_1 (implant=OFF, reports=OFF) and case_2 (implant=ON, reports=ON) to rec
    let (st, _) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/x-core/analysis-cases/{case_1}/shares"),
        Some(&owner_tok),
        Some(json!({ "email": rec_email, "includeImplantPlan": false, "includeReports": false })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);

    // GAP-9D-01: Case-only share recipient CANNOT mutate/delete/review/snapshot study_1 annotations!
    let (st, _) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/x-core/studies/{study_1}/annotations"),
        Some(&rec_tok),
        Some(json!({
            "series_uid": "ser_1",
            "viewer_type": "2d",
            "annotations": [{
                "id": format!("rec-evil-{tag}"),
                "type": "arrow",
                "coordinates": { "start": { "x": 0.1, "y": 0.2 }, "end": { "x": 0.3, "y": 0.4 } },
                "label": "Unauthorized",
                "metadata": { "finding_type": "caries", "severity": "S1", "source_width": 1024, "source_height": 768 }
            }],
            "deletedAnnotationIds": []
        })),
    )
    .await;
    assert_eq!(
        st,
        StatusCode::FORBIDDEN,
        "case-only recipient must not annotate"
    );

    let (st, _) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/x-core/studies/{study_1}/annotations/review"),
        Some(&rec_tok),
        Some(json!({ "reviewStatus": "approved", "annotationIds": [owner_ann_id] })),
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);

    let (st, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/v1/x-core/studies/{study_1}/annotation-snapshots/{snap_id}"),
        Some(&rec_tok),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);

    // Case-only recipient CANNOT mutate study/case/implant/shares/reports
    let (st, _) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/x-core/studies/{study_1}/implant-plan"),
        Some(&rec_tok),
        Some(json!({ "seriesUid": "ser_1", "expectedVersion": 0, "implants": [], "nerveCanals": [] })),
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);
    let (st, _) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/x-core/analysis-cases/{case_1}"),
        Some(&rec_tok),
        Some(json!({ "title": "Hijacked" })),
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);
    let (st, _) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/x-core/analysis-cases/{case_1}/shares"),
        Some(&rec_tok),
        Some(json!({ "email": direct_email })),
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);
    let (st, detail) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/analysis-cases/{case_1}"),
        Some(&rec_tok),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(detail["case"]["reports"].as_array().unwrap().len(), 0);
    // Isolation: study_2 is NOT in case_1
    let (st, _) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/studies/{study_2}/annotations"),
        Some(&rec_tok),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);

    // GAP-9D-02: Independent direct-share peer CANNOT overwrite or delete owner annotations, review, or delete owner snapshots!
    let (st, _) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/x-core/studies/{study_1}/share"),
        Some(&owner_tok),
        Some(json!({ "email": direct_email, "canEdit": true })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, _) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/x-core/studies/{study_1}/annotations"),
        Some(&direct_tok),
        Some(json!({
            "series_uid": "ser_1",
            "viewer_type": "2d",
            "annotations": [],
            "deletedAnnotationIds": [owner_ann_id]
        })),
    )
    .await;
    assert_eq!(
        st,
        StatusCode::FORBIDDEN,
        "direct peer must not delete owner annotation"
    );

    let (st, _) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/x-core/studies/{study_1}/annotations"),
        Some(&direct_tok),
        Some(json!({
            "series_uid": "ser_1",
            "viewer_type": "2d",
            "annotations": [{
                "id": owner_ann_id,
                "type": "arrow",
                "coordinates": { "start": { "x": 0.2, "y": 0.2 }, "end": { "x": 0.8, "y": 0.8 } },
                "label": "Tampered",
                "metadata": { "finding_type": "caries", "severity": "S1", "source_width": 1024, "source_height": 768 }
            }],
            "deletedAnnotationIds": []
        })),
    )
    .await;
    assert_eq!(
        st,
        StatusCode::OK,
        "direct peer save should skip owner annotation without failing"
    );

    let (st, _) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/x-core/studies/{study_1}/annotations/review"),
        Some(&direct_tok),
        Some(json!({ "reviewStatus": "rejected", "annotationIds": [owner_ann_id] })),
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);
    let (st, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/v1/x-core/studies/{study_1}/annotation-snapshots/{snap_id}"),
        Some(&direct_tok),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);

    // Direct peer CAN add their own annotation without touching owner's
    let peer_ann_id = format!("peer-ann-{tag}");
    let (st, _) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/x-core/studies/{study_1}/annotations"),
        Some(&direct_tok),
        Some(json!({
            "series_uid": "ser_1",
            "viewer_type": "2d",
            "annotations": [{
                "id": peer_ann_id,
                "type": "arrow",
                "coordinates": { "start": { "x": 0.2, "y": 0.3 }, "end": { "x": 0.5, "y": 0.6 } },
                "label": "Peer Note",
                "metadata": { "finding_type": "caries", "severity": "S1", "source_width": 1024, "source_height": 768 }
            }],
            "deletedAnnotationIds": []
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // Multiple active case shares: grant case_2 to rec, revoke case_1 -> study_1 & case_2 remain accessible
    let (st, _) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/x-core/analysis-cases/{case_2}/shares"),
        Some(&owner_tok),
        Some(json!({ "email": rec_email, "includeImplantPlan": true, "includeReports": true })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let (st, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/v1/x-core/analysis-cases/{case_1}/shares/{rec_id}"),
        Some(&owner_tok),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let (st, _) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/analysis-cases/{case_1}"),
        Some(&rec_tok),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);
    let (st, _) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/analysis-cases/{case_2}"),
        Some(&rec_tok),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let (st, _) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/studies/{study_1}/implant-plan?seriesUid=ser_1"),
        Some(&rec_tok),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // Last grant removed -> denied
    let (st, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/v1/x-core/analysis-cases/{case_2}/shares/{rec_id}"),
        Some(&owner_tok),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let (st, _) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/studies/{study_1}/annotations"),
        Some(&rec_tok),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);

    // Active session clinic membership deactivation takes effect immediately on existing JWT!
    let (st, _) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/studies/{study_1}/annotations"),
        Some(&admin_tok),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    sqlx::query(
        "UPDATE xcore_clinic_members SET is_active = FALSE WHERE clinic_id = $1 AND user_id = $2",
    )
    .bind(clinic_id)
    .bind(admin_id)
    .execute(&pool)
    .await
    .unwrap();
    let (st, _) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/studies/{study_1}/annotations"),
        Some(&admin_tok),
        None,
    )
    .await;
    assert_eq!(
        st,
        StatusCode::FORBIDDEN,
        "inactive clinic membership must lose access immediately"
    );

    // Unauthorized outsider denied across resources
    let (st, _) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/studies/{study_1}/annotations"),
        Some(&out_tok),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);
    let (st, _) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/analysis-cases/{case_1}"),
        Some(&out_tok),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);

    // Direct peer still retains access even though rec's case shares were revoked
    assert!(direct_id > 0);
    let (st, _) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/studies/{study_1}/implant-plan?seriesUid=ser_1"),
        Some(&direct_tok),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
}
