use sqlx::postgres::PgPoolOptions;
use xcore_server::run_migrations;

#[tokio::test]
async fn sqlx_migrator_runs_cleanly_when_database_url_is_set() {
    let Ok(database_url) = std::env::var("DATABASE_URL") else {
        return;
    };
    if database_url.trim().is_empty() {
        return;
    }

    let pool = PgPoolOptions::new()
        .max_connections(2)
        .connect(&database_url)
        .await
        .expect("failed to connect to test database");

    run_migrations(&pool).await.expect("sqlx migrations failed");

    let count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name LIKE 'xcore_%'",
    )
    .fetch_one(&pool)
    .await
    .expect("failed to query information_schema");

    assert!(
        count >= 11,
        "expected at least 11 xcore_* tables, got {count}"
    );
}
