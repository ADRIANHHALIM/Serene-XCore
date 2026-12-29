use crate::{auth, build_router, config::ServerConfig, run_migrations, AppState};
use image::{DynamicImage, ImageFormat};
use serde_json::{json, Value};
use sqlx::{postgres::PgConnectOptions, PgPool};
use std::{fs, io::Cursor};
use uuid::Uuid;

#[tokio::test]
#[ignore = "requires disposable PostgreSQL cluster on PSO_TEST_PORT"]
async fn synthetic_image_lifecycle() {
    let port = std::env::var("PSO_TEST_PORT").unwrap().parse().unwrap();
    let options = PgConnectOptions::new()
        .host("127.0.0.1")
        .port(port)
        .username("pso")
        .database("postgres");
    let admin = PgPool::connect_with(options.clone()).await.unwrap();
    let name = format!("pso_{}", Uuid::new_v4().simple());
    sqlx::query(&format!("CREATE DATABASE {name}"))
        .execute(&admin)
        .await
        .unwrap();
    let pool = PgPool::connect_with(options.database(&name)).await.unwrap();
    run_migrations(&pool).await.unwrap();
    let root = std::env::temp_dir().join(&name);
    fs::create_dir(&root).unwrap();
    let password = format!("Aa1!{}", Uuid::new_v4());
    let email = "synthetic@example.invalid";
    auth::ensure_bootstrap_admin(&pool, email, &password, "Synthetic")
        .await
        .unwrap();
    let config = ServerConfig {
        environment: crate::config::RuntimeEnvironment::Test,
        storage_root: root.clone(),
        database_url: None,
        port: 0,
        jwt_secret: Uuid::new_v4().to_string(),
        allowed_origins: vec![],
        embed_frame_ancestors: "'none'".into(),
        frontend_dist_dir: None,
        admin_bootstrap_email: None,
        admin_bootstrap_password: None,
        admin_bootstrap_name: None,
        ai_telemetry_secret: None,
        copilot_agent_url: None,
        allow_private_webhooks: false,
    };
    let state = AppState::new(config, Some(pool.clone()));
    let start = |state| async move {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/api/v1", listener.local_addr().unwrap());
        let task =
            tokio::spawn(async move { axum::serve(listener, build_router(state)).await.unwrap() });
        (url, task)
    };
    let (url, task) = start(state.clone()).await;
    let client = reqwest::Client::builder().no_proxy().build().unwrap();
    let login: Value = client
        .post(format!("{url}/auth/login"))
        .json(&json!({"email":email,"password":password}))
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .json()
        .await
        .unwrap();
    let token = login["token"].as_str().unwrap();
    let mut png = Cursor::new(Vec::new());
    DynamicImage::new_luma8(256, 256)
        .write_to(&mut png, ImageFormat::Png)
        .unwrap();
    let png = png.into_inner();
    let mut body = b"--pso\r\nContent-Disposition: form-data; name=\"files\"; filename=\"sample.png\"\r\nContent-Type: image/png\r\n\r\n".to_vec();
    body.extend_from_slice(&png);
    body.extend_from_slice(b"\r\n--pso--\r\n");
    println!("original={} multipart={}", png.len(), body.len());
    let upload: Value = client
        .post(format!("{url}/x-core/upload"))
        .bearer_auth(token)
        .header("Content-Type", "multipart/form-data; boundary=pso")
        .body(body)
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .json()
        .await
        .unwrap();
    let id = upload["id"].as_i64().unwrap();
    let usage = || {
        sqlx::query_scalar::<_, i64>(
            "SELECT COALESCE(SUM(storage_usage),0)::bigint FROM xcore_storage_quotas",
        )
        .fetch_one(&pool)
    };
    assert_eq!(usage().await.unwrap(), png.len() as i64);
    let folder = root.join(upload["folderName"].as_str().unwrap());
    assert_eq!(fs::read(folder.join("sample.png")).unwrap(), png);
    let uid: String =
        sqlx::query_scalar("SELECT folder_path FROM imaging_series WHERE study_id=$1")
            .bind(id)
            .fetch_one(&pool)
            .await
            .unwrap();
    let read = |url: String| {
        client
            .get(format!("{url}/x-core/image/{id}/{uid}"))
            .bearer_auth(token)
            .send()
    };
    let first = read(url.clone())
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .bytes()
        .await
        .unwrap();
    assert_eq!(image::load_from_memory(&first).unwrap().width(), 256);
    let warm = read(url)
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .bytes()
        .await
        .unwrap();
    assert_eq!(first, warm);
    task.abort();
    let (url, task) = start(state).await;
    let reopened = read(url.clone())
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .bytes()
        .await
        .unwrap();
    assert_eq!(first, reopened);
    if let (Ok(queue), Ok(drive_folder)) = (
        std::env::var("RESEARCH_QUEUE_DIR"),
        std::env::var("RESEARCH_DELETE_BACKUP_FOLDER_ID"),
    ) {
        let queue = std::path::Path::new(&queue);
        fs::write(queue.join("heartbeat"), "").unwrap();
        let delete_url = format!("{url}/x-core/studies/{id}");
        let blocked = client
            .delete(&delete_url)
            .bearer_auth(&token)
            .send()
            .await
            .unwrap();
        assert_eq!(blocked.status(), reqwest::StatusCode::CONFLICT);
        assert_eq!(
            blocked.json::<Value>().await.unwrap()["code"],
            "study_backup_required"
        );
        assert!(queue.join("request").is_file());
        assert!(folder.exists());

        let mut tx = pool.begin().await.unwrap();
        let version = crate::admin_research::study_version(&mut tx, id)
            .await
            .unwrap();
        tx.rollback().await.unwrap();
        let receipt = queue.join(format!("verified-study-{id}.json"));
        fs::write(
            &receipt,
            json!({"folder": drive_folder, "version": version}).to_string(),
        )
        .unwrap();

        sqlx::query(
            "UPDATE imaging_studies SET description = 'synthetic new version' WHERE id = $1",
        )
        .bind(id)
        .execute(&pool)
        .await
        .unwrap();
        let blocked = client
            .delete(&delete_url)
            .bearer_auth(&token)
            .send()
            .await
            .unwrap();
        assert_eq!(blocked.status(), reqwest::StatusCode::CONFLICT);
        assert!(folder.exists());
        let mut tx = pool.begin().await.unwrap();
        let latest = crate::admin_research::study_version(&mut tx, id)
            .await
            .unwrap();
        tx.rollback().await.unwrap();
        assert_ne!(latest, version);
        fs::write(
            receipt,
            json!({"folder": drive_folder, "version": latest}).to_string(),
        )
        .unwrap();
    }
    client
        .delete(format!("{url}/x-core/studies/{id}"))
        .bearer_auth(token)
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap();
    assert_eq!(usage().await.unwrap(), 0);
    assert!(!folder.exists());
    task.abort();
    fs::remove_dir(root).unwrap();
}
