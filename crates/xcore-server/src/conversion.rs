use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::State;
use axum::response::Response;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use tokio::sync::{broadcast, watch, Mutex};
use xcore_imaging::types::SeriesInfo;
use xcore_imaging::vti::{
    convert_series_to_vti, enforce_volume_cache_budget, find_cached_vti_for_quality,
    ConvertedVolume, QualityPreset,
};

use crate::config::volume_cache_max_bytes;
use crate::AppState;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConversionEvent {
    #[serde(rename = "studyId")]
    pub study_id: String,
    #[serde(rename = "seriesUid", skip_serializing_if = "Option::is_none")]
    pub series_uid: Option<String>,
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stage: Option<String>,
    pub progress: u8,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(rename = "updatedAt")]
    pub updated_at: DateTime<Utc>,
}

type JobOutcome = Result<ConvertedVolume, String>;

#[derive(Clone)]
pub struct ConversionManager {
    tx: broadcast::Sender<ConversionEvent>,
    in_flight: Arc<Mutex<HashMap<String, watch::Receiver<Option<JobOutcome>>>>>,
    latest_status: Arc<Mutex<HashMap<String, ConversionEvent>>>,
}

impl Default for ConversionManager {
    fn default() -> Self {
        Self::new()
    }
}

impl ConversionManager {
    pub fn new() -> Self {
        let (tx, _) = broadcast::channel(256);
        Self {
            tx,
            in_flight: Arc::new(Mutex::new(HashMap::new())),
            latest_status: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub fn subscribe(&self) -> broadcast::Receiver<ConversionEvent> {
        self.tx.subscribe()
    }

    pub async fn emit(&self, event: ConversionEvent) {
        {
            let mut guard = self.latest_status.lock().await;
            guard.insert(event.study_id.clone(), event.clone());
        }
        let _ = self.tx.send(event);
    }

    pub async fn latest_for_study(&self, study_id: &str) -> Option<ConversionEvent> {
        self.latest_status.lock().await.get(study_id).cloned()
    }

    pub async fn active_job_count(&self) -> usize {
        self.in_flight.lock().await.len()
    }

    /// Runs a conversion job with singleflight deduplication keyed by
    /// `(study_id, series_uid, quality)`. Concurrent callers for the same key
    /// await the active job instead of spawning duplicate conversions.
    pub async fn run_singleflight<F>(
        &self,
        study_id: String,
        series_uid: String,
        quality: QualityPreset,
        job: F,
    ) -> JobOutcome
    where
        F: FnOnce(broadcast::Sender<ConversionEvent>) -> JobOutcome + Send + 'static,
    {
        let key = format!("{study_id}:{series_uid}:{}", quality.as_str());

        let mut rx = {
            let mut guard = self.in_flight.lock().await;
            if let Some(existing) = guard.get(&key) {
                existing.clone()
            } else {
                let (watch_tx, watch_rx) = watch::channel(None);
                guard.insert(key.clone(), watch_rx.clone());

                let tx_clone = self.tx.clone();
                let in_flight_clone = self.in_flight.clone();
                let latest_clone = self.latest_status.clone();
                let key_clone = key.clone();
                let study_id_clone = study_id.clone();
                let series_uid_clone = series_uid.clone();

                tokio::spawn(async move {
                    let started = ConversionEvent {
                        study_id: study_id_clone.clone(),
                        series_uid: Some(series_uid_clone.clone()),
                        status: "converting".to_string(),
                        stage: Some("started".to_string()),
                        progress: 0,
                        message: Some("Starting VTI conversion".to_string()),
                        error: None,
                        updated_at: Utc::now(),
                    };
                    {
                        latest_clone
                            .lock()
                            .await
                            .insert(study_id_clone.clone(), started.clone());
                    }
                    let _ = tx_clone.send(started);

                    let tx_for_job = tx_clone.clone();
                    let outcome = match tokio::task::spawn_blocking(move || job(tx_for_job)).await {
                        Ok(res) => res,
                        Err(join_err) => Err(format!("Conversion task panicked: {join_err}")),
                    };

                    let terminal = match &outcome {
                        Ok(_) => ConversionEvent {
                            study_id: study_id_clone.clone(),
                            series_uid: Some(series_uid_clone.clone()),
                            status: "complete".to_string(),
                            stage: Some("complete".to_string()),
                            progress: 100,
                            message: Some("VTI conversion complete".to_string()),
                            error: None,
                            updated_at: Utc::now(),
                        },
                        Err(err) => ConversionEvent {
                            study_id: study_id_clone.clone(),
                            series_uid: Some(series_uid_clone.clone()),
                            status: "error".to_string(),
                            stage: Some("failed".to_string()),
                            progress: 0,
                            message: None,
                            error: Some(err.clone()),
                            updated_at: Utc::now(),
                        },
                    };

                    {
                        latest_clone
                            .lock()
                            .await
                            .insert(study_id_clone, terminal.clone());
                    }
                    let _ = tx_clone.send(terminal);
                    let _ = watch_tx.send(Some(outcome));
                    in_flight_clone.lock().await.remove(&key_clone);
                });

                watch_rx
            }
        };

        loop {
            if let Some(outcome) = rx.borrow().clone() {
                return outcome;
            }
            if rx.changed().await.is_err() {
                return Err("Conversion channel closed unexpectedly".to_string());
            }
        }
    }

    pub async fn convert_study_series(
        &self,
        study_id: String,
        study_dir: PathBuf,
        series: SeriesInfo,
        quality: QualityPreset,
    ) -> JobOutcome {
        // Uploads and immediate HTTP reads must share the same conversion job.
        // Gallery status events also identify this study by its storage folder.
        let study_id = study_dir
            .file_name()
            .and_then(|name| name.to_str())
            .map(str::to_owned)
            .unwrap_or(study_id);
        let series_uid = series.series_uid.clone();

        // Fast-path cache hit: skip re-conversion and WebSocket wait when the
        // matching quality tier is already valid on disk.
        if let Some(cached) = find_cached_vti_for_quality(&study_dir, &series_uid, quality) {
            self.emit(ConversionEvent {
                study_id,
                series_uid: Some(series_uid),
                status: "complete".to_string(),
                stage: Some("cache_hit".to_string()),
                progress: 100,
                message: Some("VTI cache ready".to_string()),
                error: None,
                updated_at: Utc::now(),
            })
            .await;
            return Ok(cached);
        }

        let study_id_for_cb = study_id.clone();
        let series_uid_for_cb = series_uid.clone();
        let budget_study_dir = study_dir.clone();

        let outcome = self
            .run_singleflight(study_id, series_uid, quality, move |tx| {
                convert_series_to_vti(&study_dir, &series, quality, |stage, progress| {
                    let status = if progress >= 100 {
                        "complete"
                    } else {
                        "converting"
                    };
                    let _ = tx.send(ConversionEvent {
                        study_id: study_id_for_cb.clone(),
                        series_uid: Some(series_uid_for_cb.clone()),
                        status: status.to_string(),
                        stage: Some(stage.to_string()),
                        progress,
                        message: None,
                        error: None,
                        updated_at: Utc::now(),
                    });
                })
                .map_err(|e| e.to_string())
            })
            .await;

        if outcome.is_ok() {
            if let (Some(max_bytes), Some(storage_root)) = (
                volume_cache_max_bytes(),
                budget_study_dir.parent().map(PathBuf::from),
            ) {
                let _ = tokio::task::spawn_blocking(move || {
                    enforce_volume_cache_budget(&storage_root, max_bytes, Some(&budget_study_dir))
                })
                .await;
            }
        }

        outcome
    }
}

pub async fn ws_conversion_status(ws: WebSocketUpgrade, State(state): State<AppState>) -> Response {
    ws.on_upgrade(move |socket| handle_conversion_socket(socket, state.conversions))
}

async fn handle_conversion_socket(mut socket: WebSocket, manager: ConversionManager) {
    let mut rx = manager.subscribe();

    loop {
        tokio::select! {
            recv = rx.recv() => {
                match recv {
                    Ok(event) => {
                        if let Ok(payload) = serde_json::to_string(&event) {
                            if socket.send(Message::Text(payload.into())).await.is_err() {
                                break;
                            }
                        }
                    }
                    Err(broadcast::error::RecvError::Lagged(_)) => continue,
                    Err(broadcast::error::RecvError::Closed) => break,
                }
            }
            incoming = socket.recv() => {
                match incoming {
                    Some(Ok(Message::Ping(data))) => {
                        if socket.send(Message::Pong(data)).await.is_err() {
                            break;
                        }
                    }
                    Some(Ok(Message::Close(_))) | None => break,
                    Some(Ok(_)) => {}
                    Some(Err(_)) => break,
                }
            }
        }
    }
}
