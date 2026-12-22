//! A clinic calibrates a machine once. Who may do that, and which pictures it reaches.

use std::path::PathBuf;

use axum::body::Body;
use axum::http::{header, Method, Request, StatusCode};
use dicom_core::{DataElement, PrimitiveValue, VR};
use dicom_dictionary_std::tags;
use dicom_object::{FileMetaTableBuilder, InMemDicomObject};
use dicom_transfer_syntax_registry::entries::IMPLICIT_VR_LITTLE_ENDIAN;
use http_body_util::BodyExt;
use serde_json::{json, Value};
use sqlx::postgres::PgPoolOptions;
use tower::ServiceExt;
use uuid::Uuid;
use xcore_server::config::ServerConfig;
use xcore_server::{build_router, run_migrations, AppState};

const STORAGE: &str = "./target/test_storage_device_scales";
const SOP: &str = "1.2.840.10008.5.1.4.1.1.1.3";

struct Ctx {
    app: axum::Router,
    pool: sqlx::PgPool,
}

struct User {
    id: i64,
    token: String,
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
            jwt_secret: "device-scale-test-secret".to_string(),
            storage_root: PathBuf::from(STORAGE),
            frontend_dist_dir: None,
            allowed_origins: vec![],
            embed_frame_ancestors: String::new(),
        };
        Some(Self {
            app: build_router(AppState::new(config, Some(pool.clone()))),
            pool,
        })
    }

    async fn send(
        &self,
        method: Method,
        uri: &str,
        token: &str,
        body: Value,
    ) -> axum::http::Response<Body> {
        let request = Request::builder()
            .method(method)
            .uri(uri)
            .header(header::AUTHORIZATION, format!("Bearer {token}"))
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(body.to_string()))
            .unwrap();
        self.app.clone().oneshot(request).await.unwrap()
    }

    async fn json(&self, uri: &str, token: &str, body: Value) -> (StatusCode, Value) {
        let response = self.send(Method::POST, uri, token, body).await;
        let status = response.status();
        let bytes = response.into_body().collect().await.unwrap().to_bytes();
        (
            status,
            serde_json::from_slice(&bytes).unwrap_or(Value::Null),
        )
    }

    async fn user(&self, label: &str) -> User {
        let (st, res) = self
            .json(
                "/api/v1/auth/register",
                "-",
                json!({ "email": format!("{label}-{}@xcore.test", Uuid::new_v4()), "password": "Password123!", "full_name": label }),
            )
            .await;
        assert_eq!(st, StatusCode::CREATED, "{res}");
        let id = res["user"]["id"].as_i64().unwrap();
        sqlx::query("UPDATE xcore_users SET roles = ARRAY['dentist'] WHERE id = $1")
            .bind(id)
            .execute(&self.pool)
            .await
            .unwrap();
        User {
            id,
            token: res["accessToken"].as_str().unwrap().to_string(),
        }
    }

    async fn clinic(&self, members: &[&User]) -> i64 {
        let clinic: i64 = sqlx::query_scalar(
            "INSERT INTO xcore_clinics (name, created_by) VALUES ('Klinik uji', $1) RETURNING id",
        )
        .bind(members[0].id)
        .fetch_one(&self.pool)
        .await
        .unwrap();
        for member in members {
            sqlx::query("INSERT INTO xcore_clinic_members (clinic_id, user_id, role, is_active) VALUES ($1, $2, 'dentist', TRUE)")
                .bind(clinic).bind(member.id).execute(&self.pool).await.unwrap();
        }
        clinic
    }

    /// A study with one radiograph from `device`, or a plain PNG without one.
    async fn study(
        &self,
        owner: &User,
        clinic: Option<i64>,
        device: Option<(&str, &str)>,
        size: u16,
    ) -> Picture {
        let folder = format!("device-{}", Uuid::new_v4());
        let id: i64 = sqlx::query_scalar(
            "INSERT INTO imaging_studies (dentist_id, clinic_id, study_date, modality, folder_name) VALUES ($1, $2, '2026-12-22', 'IO', $3) RETURNING id",
        )
        .bind(owner.id).bind(clinic).bind(&folder).fetch_one(&self.pool).await.unwrap();
        let dir = PathBuf::from(STORAGE).join(folder);
        std::fs::create_dir_all(&dir).unwrap();
        let uid = match device {
            Some((model, serial)) => {
                write_radiograph(&dir.join("a.dcm"), model, serial, size);
                "1.2.3.9"
            }
            None => {
                image::GrayImage::from_pixel(size.into(), 4, image::Luma([9]))
                    .save(dir.join("foto.png"))
                    .unwrap();
                "static_2d_0_foto"
            }
        };
        Picture { study: id, uid }
    }

    async fn info(&self, picture: &Picture, token: &str) -> Value {
        let uri = format!(
            "/api/v1/x-core/image-source/{}/{}",
            picture.study, picture.uid
        );
        let response = self.send(Method::GET, &uri, token, Value::Null).await;
        assert_eq!(response.status(), StatusCode::OK);
        serde_json::from_str(response.headers()["X-Image-Info"].to_str().unwrap()).unwrap()
    }

    async fn remember(&self, picture: &Picture, token: &str, mm: Option<f64>) -> StatusCode {
        self.send(
            Method::PUT,
            &format!("/api/v1/x-core/studies/{}/device-scale", picture.study),
            token,
            json!({ "picture_key": picture.uid, "mm_per_pixel": mm, "reference_label": "Bola 5 mm" }),
        )
        .await
        .status()
    }
}

struct Picture {
    study: i64,
    uid: &'static str,
}

fn write_radiograph(path: &std::path::Path, model: &str, serial: &str, columns: u16) {
    let mut obj = InMemDicomObject::new_empty();
    for (tag, vr, value) in [
        (tags::MODALITY, VR::CS, "IO"),
        (tags::SOP_CLASS_UID, VR::UI, SOP),
        (tags::SOP_INSTANCE_UID, VR::UI, "1.2.3.9.1"),
        (tags::SERIES_INSTANCE_UID, VR::UI, "1.2.3.9"),
        (tags::PHOTOMETRIC_INTERPRETATION, VR::CS, "MONOCHROME2"),
        (tags::IMAGER_PIXEL_SPACING, VR::DS, "0.03\\0.03"),
        (tags::MANUFACTURER, VR::LO, "Contoh"),
        (tags::MANUFACTURER_MODEL_NAME, VR::LO, model),
        (tags::DEVICE_SERIAL_NUMBER, VR::LO, serial),
    ] {
        obj.put(DataElement::new(tag, vr, PrimitiveValue::from(value)));
    }
    for (tag, value) in [
        (tags::ROWS, 4u16),
        (tags::COLUMNS, columns),
        (tags::SAMPLES_PER_PIXEL, 1),
        (tags::BITS_ALLOCATED, 8),
        (tags::BITS_STORED, 8),
        (tags::HIGH_BIT, 7),
        (tags::PIXEL_REPRESENTATION, 0),
    ] {
        obj.put(DataElement::new(tag, VR::US, PrimitiveValue::from(value)));
    }
    obj.put(DataElement::new(
        tags::PIXEL_DATA,
        VR::OB,
        PrimitiveValue::from(vec![7u8; usize::from(columns) * 4]),
    ));
    let meta = FileMetaTableBuilder::new()
        .media_storage_sop_class_uid(SOP)
        .media_storage_sop_instance_uid("1.2.3.9.1")
        .transfer_syntax(IMPLICIT_VR_LITTLE_ENDIAN.uid());
    obj.with_meta(meta).unwrap().write_to_file(path).unwrap();
}

#[tokio::test]
async fn one_calibration_reaches_every_picture_of_that_machine_and_no_other() {
    let Some(ctx) = Ctx::new().await else { return };
    let (first, colleague) = (ctx.user("satu").await, ctx.user("dua").await);
    let clinic = Some(ctx.clinic(&[&first, &colleague]).await);
    let sensor = Some(("Sensor 2", "A-1"));
    let calibrated = ctx.study(&first, clinic, sensor, 6).await;
    let later = ctx.study(&colleague, clinic, sensor, 6).await;
    let other_unit = ctx
        .study(&first, clinic, Some(("Sensor 2", "A-2")), 6)
        .await;
    let other_size = ctx.study(&first, clinic, sensor, 8).await;

    assert_eq!(
        ctx.info(&later, &colleague.token).await["deviceScale"],
        Value::Null
    );
    assert_eq!(
        ctx.remember(&calibrated, &first.token, Some(0.028)).await,
        StatusCode::OK
    );
    let found = ctx.info(&later, &colleague.token).await;
    assert_eq!(found["deviceScale"]["mm_per_pixel"], 0.028);
    assert_eq!(found["deviceScale"]["offered"], false);
    assert_eq!(found["device"], "Contoh Sensor 2");
    assert!(
        !found.to_string().contains("A-1"),
        "the serial number is not shown"
    );
    for picture in [&other_unit, &other_size] {
        assert_eq!(
            ctx.info(picture, &first.token).await["deviceScale"],
            Value::Null
        );
    }

    // Correcting it corrects every picture; forgetting it takes it away everywhere.
    assert_eq!(
        ctx.remember(&later, &colleague.token, Some(0.027)).await,
        StatusCode::OK
    );
    assert_eq!(
        ctx.info(&calibrated, &first.token).await["deviceScale"]["mm_per_pixel"],
        0.027
    );
    assert_eq!(
        ctx.remember(&later, &colleague.token, None).await,
        StatusCode::OK
    );
    assert_eq!(
        ctx.info(&calibrated, &first.token).await["deviceScale"],
        Value::Null
    );
}

#[tokio::test]
async fn only_the_owning_clinic_may_change_a_machines_scale() {
    let Some(ctx) = Ctx::new().await else { return };
    let owner = ctx.user("pemilik").await;
    let outsider = ctx.user("penerima").await;
    let clinic = ctx.clinic(&[&owner]).await;
    ctx.clinic(&[&outsider]).await;
    let sensor = Some(("Sensor 3", "B-1"));
    let shared = ctx.study(&owner, Some(clinic), sensor, 6).await;
    sqlx::query("INSERT INTO study_dentist_shares (study_id, owner_dentist_id, recipient_dentist_id, created_by) VALUES ($1, $2, $3, $2)")
        .bind(shared.study).bind(owner.id).bind(outsider.id).execute(&ctx.pool).await.unwrap();

    assert_eq!(
        ctx.remember(&shared, &outsider.token, Some(0.02)).await,
        StatusCode::FORBIDDEN
    );
    for scope in [
        json!({ "study_id": shared.study, "readonly": true }),
        json!({ "study_id": shared.study, "readonly": false }),
    ] {
        let (st, res) = ctx
            .json("/api/v1/auth/embed-token", &owner.token, scope)
            .await;
        assert_eq!(st, StatusCode::CREATED, "{res}");
        let embed = res["embed_token"].as_str().unwrap();
        assert_eq!(
            ctx.remember(&shared, embed, Some(0.02)).await,
            StatusCode::FORBIDDEN
        );
    }
    assert_eq!(
        ctx.remember(&shared, &owner.token, Some(900.0)).await,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        ctx.remember(&shared, &owner.token, Some(0.02)).await,
        StatusCode::OK
    );
    // The recipient reads the same numbers as the owner, but their own pictures from the
    // same model keep out of it: another clinic's calibration is not theirs.
    let seen = ctx.info(&shared, &outsider.token).await;
    assert_eq!(seen["deviceScale"]["mm_per_pixel"], 0.02);
    assert_eq!(seen["mayRemember"], false);
    assert_eq!(ctx.info(&shared, &owner.token).await["mayRemember"], true);
    let own = ctx.study(&outsider, None, sensor, 6).await;
    assert_eq!(
        ctx.info(&own, &outsider.token).await["deviceScale"],
        Value::Null
    );
}

#[tokio::test]
async fn a_picture_without_a_machine_only_gets_an_offer() {
    let Some(ctx) = Ctx::new().await else { return };
    let solo = ctx.user("mandiri").await;
    let calibrated = ctx.study(&solo, None, None, 6).await;
    let same_size = ctx.study(&solo, None, None, 6).await;
    let with_machine = ctx.study(&solo, None, Some(("Sensor 4", "C-1")), 6).await;
    assert_eq!(
        ctx.remember(&calibrated, &solo.token, Some(0.05)).await,
        StatusCode::OK
    );
    let found = ctx.info(&same_size, &solo.token).await;
    assert_eq!(found["deviceScale"]["offered"], true);
    assert_eq!(found["device"], Value::Null);
    assert_eq!(found["manualCalibration"], Value::Null);

    // Taking the offer keeps saying that it was not measured on this picture.
    let uri = format!("/api/v1/x-core/studies/{}/calibration", same_size.study);
    let mut body = json!({ "series_uid": same_size.uid, "mm_per_pixel": 0.05, "same_size": true });
    let res = ctx
        .send(Method::PATCH, &uri, &solo.token, body.clone())
        .await;
    assert_eq!(res.status(), StatusCode::OK);
    let found = ctx.info(&same_size, &solo.token).await;
    assert_eq!(found["borrowedScale"]["mm_per_pixel"], 0.05);
    assert_eq!(
        found["manualCalibration"],
        Value::Null,
        "the older viewer would write plain mm"
    );
    body["same_size"] = json!(false);
    ctx.send(Method::PATCH, &uri, &solo.token, body.clone())
        .await;
    let found = ctx.info(&same_size, &solo.token).await;
    assert_eq!(found["manualCalibration"]["mm_per_pixel"], 0.05);
    assert_eq!(found["borrowedScale"], Value::Null);
    body["mm_per_pixel"] = Value::Null;
    ctx.send(Method::PATCH, &uri, &solo.token, body).await;
    let found = ctx.info(&same_size, &solo.token).await;
    assert_eq!(found["manualCalibration"], Value::Null);
    assert_eq!(
        ctx.info(&with_machine, &solo.token).await["deviceScale"],
        Value::Null
    );
}
