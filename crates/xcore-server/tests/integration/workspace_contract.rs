//! Pins the JSON the web workspace sends (`contracts/*.json`, also asserted by the
//! frontend suite) and the access rules around cases, shares, approvals and embeds.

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

const ANNOTATION_SAVE: &str = include_str!("../../../../contracts/annotation-save.json");
const ANNOTATION_SNAPSHOT: &str = include_str!("../../../../contracts/annotation-snapshot.json");
const CASE_CREATE: &str = include_str!("../../../../contracts/analysis-case-create.json");

const WORKSPACE_RECORDS: &str = include_str!("../../../../contracts/workspace-records.json");

struct Ctx {
    app: axum::Router,
    pool: sqlx::PgPool,
}

struct User {
    id: i64,
    token: String,
    email: String,
}

impl Ctx {
    async fn new() -> Option<Self> {
        let url = std::env::var("DATABASE_URL")
            .ok()
            .filter(|u| !u.trim().is_empty())?;
        let pool = PgPoolOptions::new()
            .max_connections(5)
            .connect(&url)
            .await
            .expect("connect");
        run_migrations(&pool).await.expect("migrate");
        let config = ServerConfig {
            port: 8080,
            database_url: None,
            jwt_secret: "workspace-contract-test-secret".to_string(),
            storage_root: PathBuf::from("./target/test_storage_workspace_contract"),
            frontend_dist_dir: None,
            allowed_origins: vec![],
            embed_frame_ancestors: String::new(),
        };
        Some(Self {
            app: build_router(AppState::new(config, Some(pool.clone()))),
            pool,
        })
    }

    async fn raw(
        &self,
        method: Method,
        uri: &str,
        token: &str,
        body: String,
    ) -> (StatusCode, Value) {
        let req = Request::builder()
            .method(method)
            .uri(uri)
            .header(header::AUTHORIZATION, format!("Bearer {token}"))
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(body))
            .unwrap();
        let resp = self.app.clone().oneshot(req).await.unwrap();
        let status = resp.status();
        let bytes = resp.into_body().collect().await.unwrap().to_bytes();
        let value = serde_json::from_slice(&bytes)
            .unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&bytes).into_owned()));
        (status, value)
    }

    async fn post(&self, uri: &str, user: &str, body: Value) -> (StatusCode, Value) {
        self.raw(Method::POST, uri, user, body.to_string()).await
    }

    async fn get(&self, uri: &str, token: &str) -> (StatusCode, Value) {
        self.raw(Method::GET, uri, token, String::new()).await
    }

    async fn user(&self, label: &str, roles: &[&str]) -> User {
        let email = format!("{label}-{}@xcore.test", Uuid::new_v4());
        let (st, res) = self
            .post(
                "/api/v1/auth/register",
                "-",
                json!({
                    "email": email, "password": "Password123!", "full_name": label
                }),
            )
            .await;
        assert_eq!(st, StatusCode::CREATED, "{res}");
        let id = res["user"]["id"].as_i64().unwrap();
        sqlx::query("UPDATE xcore_users SET roles = $2 WHERE id = $1")
            .bind(id)
            .bind(roles.iter().map(|r| r.to_string()).collect::<Vec<_>>())
            .execute(&self.pool)
            .await
            .unwrap();
        User {
            id,
            token: res["accessToken"].as_str().unwrap().to_string(),
            email,
        }
    }

    async fn patient(&self, owner: &User) -> i64 {
        let (st, res) = self
            .post(
                "/api/v1/patients",
                &owner.token,
                json!({ "full_name": "Pasien Kontrak" }),
            )
            .await;
        assert_eq!(st, StatusCode::CREATED, "{res}");
        res["id"]
            .as_i64()
            .or_else(|| res["patient"]["id"].as_i64())
            .unwrap()
    }

    async fn study(&self, owner: &User, patient_id: i64) -> i64 {
        sqlx::query_scalar(
            "INSERT INTO imaging_studies (patient_id, dentist_id, study_date, modality, folder_name) VALUES ($1, $2, '2026-12-22', 'DX', $3) RETURNING id",
        )
        .bind(patient_id)
        .bind(owner.id)
        .bind(format!("contract-{}", Uuid::new_v4()))
        .fetch_one(&self.pool)
        .await
        .unwrap()
    }

    /// Inserts a case directly so tests can also build states the API refuses to create.
    async fn case(&self, owner: &User, patient_id: i64, study_id: i64) -> Uuid {
        let case_id = Uuid::new_v4();
        sqlx::query("INSERT INTO xcore_analysis_cases (id, patient_id, created_by, title) VALUES ($1, $2, $3, 'Kasus uji')")
            .bind(case_id).bind(patient_id).bind(owner.id).execute(&self.pool).await.unwrap();
        sqlx::query("INSERT INTO xcore_analysis_case_items (id, case_id, study_id, series_uid, radiograph_type, display_order) VALUES ($1, $2, $3, 'series-kontrak', 'PANORAMIC', 0)")
            .bind(Uuid::new_v4()).bind(case_id).bind(study_id).execute(&self.pool).await.unwrap();
        case_id
    }

    async fn embed(&self, user: &User, scope: Value) -> String {
        let (st, res) = self
            .post("/api/v1/auth/embed-token", &user.token, scope)
            .await;
        assert_eq!(st, StatusCode::CREATED, "{res}");
        res["embed_token"].as_str().unwrap().to_string()
    }
}

#[tokio::test]
async fn ui_annotation_payloads_are_accepted_verbatim() {
    let Some(ctx) = Ctx::new().await else { return };
    let owner = ctx.user("kontrak-anotasi", &["dentist"]).await;
    let patient = ctx.patient(&owner).await;
    let study = ctx.study(&owner, patient).await;

    // Annotation ids are global primary keys; keep the raw text otherwise untouched.
    let unique = format!("annotation-{}", Uuid::new_v4());
    let body = ANNOTATION_SAVE.replace("annotation-kontrak-1", &unique);
    let (st, res) = ctx
        .raw(
            Method::POST,
            &format!("/api/v1/x-core/studies/{study}/annotations"),
            &owner.token,
            body,
        )
        .await;
    assert_eq!(st, StatusCode::OK, "{res}");
    assert_eq!(res["annotations"][0]["type"], "circle");

    let (st, res) = ctx
        .get(
            &format!("/api/v1/x-core/studies/{study}/annotations?series_uid=series-kontrak&viewer_type=2d"),
            &owner.token,
        )
        .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(res["annotations"][0]["id"], unique.as_str());
    assert_eq!(res["annotations"][0]["metadata"]["tooth_number"], "38");

    let (st, res) = ctx
        .raw(
            Method::POST,
            &format!("/api/v1/x-core/studies/{study}/annotation-snapshots"),
            &owner.token,
            ANNOTATION_SNAPSHOT.to_string(),
        )
        .await;
    assert!(st.is_success(), "{st} {res}");
}

#[tokio::test]
async fn ui_case_create_payload_is_accepted_verbatim() {
    let Some(ctx) = Ctx::new().await else { return };
    let owner = ctx.user("kontrak-kasus", &["dentist"]).await;
    let patient = ctx.patient(&owner).await;
    let study = ctx.study(&owner, patient).await;

    let body = CASE_CREATE
        .replace("900000001", &patient.to_string())
        .replace("900000002", &study.to_string())
        .replace(
            "551961c9-3a64-4ab9-abad-f20df31487e4",
            &Uuid::new_v4().to_string(),
        );
    let (st, res) = ctx
        .raw(
            Method::POST,
            "/api/v1/x-core/analysis-cases",
            &owner.token,
            body,
        )
        .await;
    assert_eq!(st, StatusCode::CREATED, "{res}");
    assert_eq!(res["case"]["items"][0]["study_id"].as_i64(), Some(study));
}

#[tokio::test]
async fn embed_tokens_cannot_use_the_approval_workflow() {
    let Some(ctx) = Ctx::new().await else { return };
    let student = ctx.user("embed-mahasiswa", &["student"]).await;
    let dpjp = ctx.user("embed-dpjp", &["dentist"]).await;
    let patient = ctx.patient(&student).await;
    let study = ctx.study(&student, patient).await;
    let (st, res) = ctx
        .post(
            "/api/v1/student-supervisors",
            &student.token,
            json!({ "supervisorDentistId": dpjp.id, "studyId": study }),
        )
        .await;
    assert_eq!(st, StatusCode::CREATED, "{res}");
    let approval = res["assignment"]["id"].as_i64().unwrap();

    for readonly in [true, false] {
        let embed = ctx.embed(&dpjp, json!({ "readonly": readonly })).await;
        let (st, _) = ctx
            .post(
                &format!("/api/v1/student-approvals/{approval}/decision"),
                &embed,
                json!({ "decision": "approve" }),
            )
            .await;
        assert_eq!(st, StatusCode::FORBIDDEN);
        assert_eq!(
            ctx.get("/api/v1/student-approvals", &embed).await.0,
            StatusCode::FORBIDDEN
        );
    }
    let status: String =
        sqlx::query_scalar("SELECT status FROM student_supervisor_approvals WHERE id = $1")
            .bind(approval)
            .fetch_one(&ctx.pool)
            .await
            .unwrap();
    assert_eq!(status, "pending");

    let (st, _) = ctx
        .post(
            &format!("/api/v1/student-approvals/{approval}/decision"),
            &dpjp.token,
            json!({ "decision": "approve" }),
        )
        .await;
    assert_eq!(st, StatusCode::OK);
}

#[tokio::test]
async fn embed_case_scope_is_not_widened_by_a_share() {
    let Some(ctx) = Ctx::new().await else { return };
    let owner = ctx.user("embed-pemilik", &["dentist"]).await;
    let recipient = ctx.user("embed-penerima", &["dentist"]).await;
    let patient = ctx.patient(&owner).await;
    let study = ctx.study(&owner, patient).await;
    let shared = ctx.case(&owner, patient, study).await;
    let (st, res) = ctx
        .post(
            &format!("/api/v1/x-core/analysis-cases/{shared}/shares"),
            &owner.token,
            json!({ "email": recipient.email }),
        )
        .await;
    assert_eq!(st, StatusCode::CREATED, "{res}");

    let uri = format!("/api/v1/x-core/analysis-cases/{shared}");
    assert_eq!(ctx.get(&uri, &recipient.token).await.0, StatusCode::OK);

    let other_scope = ctx
        .embed(
            &recipient,
            json!({ "case_id": Uuid::new_v4(), "readonly": true }),
        )
        .await;
    assert_eq!(ctx.get(&uri, &other_scope).await.0, StatusCode::FORBIDDEN);
    assert_eq!(
        ctx.get(&format!("{uri}/reports"), &other_scope).await.0,
        StatusCode::FORBIDDEN
    );
    let (_, list) = ctx.get("/api/v1/x-core/analysis-cases", &other_scope).await;
    assert_eq!(list["cases"].as_array().unwrap().len(), 0);

    let right_scope = ctx
        .embed(&recipient, json!({ "case_id": shared, "readonly": true }))
        .await;
    assert_eq!(ctx.get(&uri, &right_scope).await.0, StatusCode::OK);
}

#[tokio::test]
async fn read_access_to_a_study_does_not_allow_passing_it_on() {
    let Some(ctx) = Ctx::new().await else { return };
    let owner = ctx.user("studi-pemilik", &["dentist"]).await;
    let colleague = ctx.user("studi-rekan", &["dentist"]).await;
    let outsider = ctx.user("studi-luar", &["dentist"]).await;
    let student = ctx.user("studi-mahasiswa", &["student"]).await;
    let patient = ctx.patient(&owner).await;
    let study = ctx.study(&owner, patient).await;
    let study_uri = format!("/api/v1/x-core/studies/{study}");

    let foreign_case = ctx.case(&colleague, patient, study).await;
    let (st, res) = ctx
        .post(
            &format!("/api/v1/x-core/analysis-cases/{foreign_case}/shares"),
            &colleague.token,
            json!({ "email": outsider.email }),
        )
        .await;
    assert_eq!(st, StatusCode::FORBIDDEN);
    assert_eq!(res["code"], "case_contains_foreign_study");

    // Even a share row created before this rule existed must not open the study.
    sqlx::query("INSERT INTO analysis_case_shares (case_id, owner_dentist_id, recipient_dentist_id, created_by) VALUES ($1, $2, $3, $2)")
        .bind(foreign_case).bind(colleague.id).bind(outsider.id).execute(&ctx.pool).await.unwrap();
    assert_eq!(
        ctx.get(&study_uri, &outsider.token).await.0,
        StatusCode::FORBIDDEN
    );

    let student_case = ctx.case(&student, ctx.patient(&student).await, study).await;
    let (st, res) = ctx
        .post(
            "/api/v1/student-supervisors",
            &student.token,
            json!({ "supervisorDentistId": outsider.id, "analysisCaseId": student_case }),
        )
        .await;
    assert_eq!(st, StatusCode::FORBIDDEN, "{res}");

    // The owner can share, and is told when a case still exposes a revoked study.
    let own_case = ctx.case(&owner, patient, study).await;
    let (st, _) = ctx
        .post(
            &format!("/api/v1/x-core/analysis-cases/{own_case}/shares"),
            &owner.token,
            json!({ "email": outsider.email }),
        )
        .await;
    assert_eq!(st, StatusCode::CREATED);
    assert_eq!(ctx.get(&study_uri, &outsider.token).await.0, StatusCode::OK);
    let (st, res) = ctx
        .raw(
            Method::DELETE,
            &format!("{study_uri}/shares/dentists/{}", outsider.id),
            &owner.token,
            String::new(),
        )
        .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(res["stillSharedByCases"][0], "Kasus uji");
}

#[tokio::test]
async fn workspace_records_survive_a_round_trip() {
    let Some(ctx) = Ctx::new().await else { return };
    let owner = ctx.user("rekaman", &["dentist"]).await;
    let patient = ctx.patient(&owner).await;
    let study = ctx.study(&owner, patient).await;
    let mut records: Value = serde_json::from_str(WORKSPACE_RECORDS).unwrap();
    for record in records.as_array_mut().unwrap() {
        // Ids are global in the database and this test may run more than once.
        record["id"] = json!(format!("{}-{study}", record["id"].as_str().unwrap()));
    }
    let uri = format!("/api/v1/x-core/studies/{study}/annotations");
    let body = json!({ "series_uid": "r", "viewer_type": "slice", "annotations": records, "deleted_annotation_ids": [] });
    let (st, res) = ctx.post(&uri, &owner.token, body).await;
    assert!(st.is_success(), "{st} {res}");
    let (st, saved) = ctx
        .get(
            &format!("{uri}?series_uid=r&viewer_type=slice"),
            &owner.token,
        )
        .await;
    assert_eq!(st, StatusCode::OK, "{saved}");
    let list = saved["annotations"]
        .as_array()
        .or_else(|| saved.as_array())
        .unwrap();
    assert_eq!(list.len(), records.as_array().unwrap().len());
    for record in records.as_array().unwrap() {
        let found = list.iter().find(|row| row["id"] == record["id"]).unwrap();
        assert_eq!(found["coordinates"], record["coordinates"]);
        assert_eq!(
            found["metadata"]["measurement_kind"],
            record["metadata"]["measurement_kind"]
        );
    }
}

#[tokio::test]
async fn a_radiograph_without_a_scale_never_gets_one() {
    let Some(ctx) = Ctx::new().await else { return };
    let owner = ctx.user("skala", &["dentist"]).await;
    let stranger = ctx.user("orang-lain", &["dentist"]).await;
    let patient = ctx.patient(&owner).await;
    let study = ctx.study(&owner, patient).await;
    let folder: String =
        sqlx::query_scalar("SELECT folder_name FROM imaging_studies WHERE id = $1")
            .bind(study)
            .fetch_one(&ctx.pool)
            .await
            .unwrap();
    let dir = PathBuf::from("./target/test_storage_workspace_contract").join(folder);
    std::fs::create_dir_all(&dir).unwrap();
    image::GrayImage::from_fn(6, 4, |x, _| image::Luma([x as u8 * 40]))
        .save(dir.join("foto.png"))
        .unwrap();

    let get = |uri: String, token: String| {
        let app = ctx.app.clone();
        async move {
            let request = Request::builder()
                .uri(uri)
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .body(Body::empty())
                .unwrap();
            app.oneshot(request).await.unwrap()
        }
    };
    let uid = "static_2d_0_foto";
    let source = format!("/api/v1/x-core/image-source/{study}/{uid}");

    let rendered = get(
        format!("/api/v1/x-core/image/{study}/{uid}"),
        owner.token.clone(),
    )
    .await;
    assert_eq!(rendered.status(), StatusCode::OK);
    assert!(
        rendered.headers().get("X-Pixel-Spacing").is_none(),
        "no invented millimetres"
    );
    let (_, metadata) = ctx
        .get(
            &format!("/api/v1/x-core/metadata/{study}?series_uid={uid}"),
            &owner.token,
        )
        .await;
    assert_eq!(metadata["pixel_spacing"], Value::Null);

    let info = |response: &axum::http::Response<Body>| -> Value {
        serde_json::from_str(response.headers()["X-Image-Info"].to_str().unwrap()).unwrap()
    };
    let first = get(source.clone(), owner.token.clone()).await;
    assert_eq!(first.status(), StatusCode::OK);
    let told = info(&first);
    assert_eq!(
        (told["width"].as_i64(), told["spacing"].clone()),
        (Some(6), Value::Null)
    );
    let bytes = first.into_body().collect().await.unwrap().to_bytes();
    assert_eq!(bytes[..6], [0, 40, 80, 120, 160, 200]);

    let (st, res) = ctx.raw(Method::PATCH, &format!("/api/v1/x-core/studies/{study}/calibration"), &owner.token,
        json!({ "series_uid": uid, "mm_per_pixel": 0.1, "reference_label": "Bola ⌀5 mm", "reference_length_mm": 5.0 }).to_string()).await;
    assert_eq!(st, StatusCode::OK, "{res}");
    let calibrated = info(&get(source.clone(), owner.token.clone()).await);
    assert_eq!(calibrated["manualCalibration"]["mm_per_pixel"], 0.1);
    assert_eq!(
        calibrated["manualCalibration"]["reference_label"],
        "Bola ⌀5 mm"
    );

    assert_eq!(
        get(source, stranger.token.clone()).await.status(),
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        get(
            format!("/api/v1/x-core/image-source/{study}/lain"),
            owner.token.clone()
        )
        .await
        .status(),
        StatusCode::NOT_FOUND
    );
    std::fs::remove_dir_all(dir).ok();
}
