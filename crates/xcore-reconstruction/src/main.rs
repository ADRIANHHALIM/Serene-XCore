mod stereo;
mod video;

use std::{net::Ipv4Addr, sync::Arc, time::Duration};

use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, State},
    http::{StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use serde::Serialize;
use tokio::{net::TcpListener, sync::Semaphore};

#[derive(Serialize)]
struct Health {
    service: &'static str,
    compute: &'static str,
    video: bool,
}

#[derive(Serialize)]
struct Error {
    error: &'static str,
}

fn error(status: StatusCode, message: &'static str) -> Response {
    (status, Json(Error { error: message })).into_response()
}

async fn reconstruct(
    State(slots): State<Arc<Semaphore>>,
    Json(input): Json<stereo::StereoPair>,
) -> Response {
    let Ok(permit) = slots.try_acquire_owned() else {
        return error(StatusCode::SERVICE_UNAVAILABLE, "Reconstruction is busy");
    };

    let result = tokio::task::spawn_blocking(move || {
        let _permit = permit;
        stereo::reconstruct(input)
    })
    .await;

    match result {
        Ok(Ok(ply)) => (
            [
                (header::CONTENT_TYPE, "application/octet-stream"),
                (header::CACHE_CONTROL, "no-store"),
            ],
            ply,
        )
            .into_response(),
        Ok(Err(message)) => error(StatusCode::UNPROCESSABLE_ENTITY, message),
        Err(_) => error(StatusCode::INTERNAL_SERVER_ERROR, "Reconstruction failed"),
    }
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let port = match std::env::var("RECONSTRUCTION_PORT") {
        Ok(value) => value.parse::<u16>()?,
        Err(std::env::VarError::NotPresent) => 8091,
        Err(error) => return Err(error.into()),
    };

    let slots = Arc::new(Semaphore::new(1));
    let auth_url = format!(
        "{}/api/v1/auth/me",
        std::env::var("XCORE_BACKEND_URL")
            .unwrap_or_else(|_| "http://127.0.0.1:8080".to_owned())
            .trim_end_matches('/')
    );
    let video = video::VideoService {
        slots: Arc::clone(&slots),
        auth_client: reqwest::Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(5))
            .redirect(reqwest::redirect::Policy::none())
            .build()?,
        auth_url,
        ffmpeg: std::env::var_os("RECONSTRUCTION_FFMPEG").unwrap_or_else(|| "ffmpeg".into()),
        colmap: std::env::var_os("RECONSTRUCTION_COLMAP").unwrap_or_else(|| "colmap".into()),
    };

    let app = Router::new()
        .route(
            "/health",
            get(|| async {
                Json(Health {
                    service: "reconstruction",
                    compute: "cpu",
                    video: true,
                })
            }),
        )
        .route("/v1/reconstruct/stereo", post(reconstruct))
        .layer(DefaultBodyLimit::max(4 * 1024 * 1024))
        .with_state(slots)
        .merge(
            Router::new()
                .route("/v1/reconstruct/video", post(video::reconstruct))
                .with_state(video),
        );

    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, port)).await?;
    println!(
        "CPU reconstruction service listening on http://{}",
        listener.local_addr()?
    );
    axum::serve(listener, app).await?;
    Ok(())
}
