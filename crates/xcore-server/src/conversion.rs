use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::State;
use axum::response::Response;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use tokio::sync::{broadcast, watch, Mutex, Semaphore};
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
// Cache files are disposable. Keep the outcome of each initial conversion
// independently so eviction and late notifications cannot undo a success.
type SeriesStates = std::collections::BTreeMap<String, String>;

fn apply_result(states: &mut SeriesStates, uid: &str, success: bool) -> Option<&'static str> {
    let state = states.get_mut(uid)?;
    if state == "ready" || (!success && state == "error") {
        return None;
    }
    *state = if success { "ready" } else { "error" }.to_owned();
    Some(if states.values().any(|s| s == "processing") {
        "processing"
    } else if states.values().all(|s| s == "ready") {
        "ready"
    } else {
        "error"
    })
}

#[derive(sqlx::FromRow)]
struct PendingStudy {
    dentist_id: Option<i64>,
    clinic_id: Option<i64>,
    patient_id: Option<i64>,
    modality: String,
    conversions: Option<sqlx::types::Json<SeriesStates>>,
}

pub(crate) async fn record_result(
    pool: &sqlx::PgPool,
    study_id: i64,
    dir: &std::path::Path,
    uid: &str,
    success: bool,
) -> Result<(), sqlx::Error> {
    let mut tx = pool.begin().await?;
    let Some(study) = sqlx::query_as::<_, PendingStudy>(
        "SELECT dentist_id, clinic_id, patient_id, modality, metadata->'volumeConversions' AS conversions
         FROM imaging_studies WHERE id = $1 AND status IN ('processing', 'error') FOR UPDATE",
    )
    .bind(study_id)
    .fetch_optional(&mut *tx)
    .await? else { return Ok(()) };

    let mut states = match study.conversions {
        Some(states) => states.0,
        None => {
            // Older uploads have no per-series outcomes. Only recover after
            // checking that the scan still covers every originally indexed series.
            let indexed: Vec<String> =
                sqlx::query_scalar("SELECT folder_path FROM imaging_series WHERE study_id = $1")
                    .bind(study_id)
                    .fetch_all(&mut *tx)
                    .await?;
            let dir = dir.to_owned();
            let Ok(Ok(scan)) = tokio::task::spawn_blocking(move || {
                xcore_imaging::dicom::scan_study_directory(&dir)
            })
            .await
            else {
                return Ok(());
            };
            if indexed.is_empty()
                || !indexed
                    .iter()
                    .all(|key| scan.series.iter().any(|s| &s.series_uid == key))
            {
                return Ok(());
            }
            scan.series
                .into_iter()
                .filter(|s| s.classification == xcore_imaging::types::SeriesClassification::ThreeD)
                .map(|s| (s.series_uid, "error".to_owned()))
                .collect()
        }
    };

    let Some(status) = apply_result(&mut states, uid, success) else {
        return Ok(());
    };
    sqlx::query(
        "UPDATE imaging_studies SET status = $2,
         metadata = jsonb_set(COALESCE(metadata, '{}'::jsonb), '{volumeConversions}', $3)
         WHERE id = $1",
    )
    .bind(study_id)
    .bind(status)
    .bind(sqlx::types::Json(states))
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    if let (Some(owner), "ready") = (study.dentist_id, status) {
        crate::webhooks::enqueue_webhook_event(
            pool,
            owner,
            study.clinic_id,
            "study.ready",
            serde_json::json!({
                "event": "study.ready",
                "study_id": study_id,
                "patient_id": study.patient_id,
                "modality": study.modality,
                "status": status,
            }),
        )
        .await;
    }
    Ok(())
}

pub fn default_max_concurrent_conversions() -> usize {
    if let Ok(raw) = std::env::var("MAX_CONCURRENT_CONVERSIONS") {
        if let Ok(parsed) = raw.trim().parse::<usize>() {
            return parsed.clamp(1, 8);
        }
    }
    let cpus = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(2);
    if cpus <= 2 {
        1
    } else if cpus <= 6 {
        2
    } else {
        3
    }
}

#[derive(Clone)]
pub struct ConversionManager {
    tx: broadcast::Sender<ConversionEvent>,
    in_flight: Arc<Mutex<HashMap<String, watch::Receiver<Option<JobOutcome>>>>>,
    latest_status: Arc<Mutex<HashMap<String, ConversionEvent>>>,
    concurrency_limit: Arc<Semaphore>,
    max_concurrent: usize,
}

impl Default for ConversionManager {
    fn default() -> Self {
        Self::new()
    }
}

impl ConversionManager {
    pub fn new() -> Self {
        Self::with_max_concurrent(default_max_concurrent_conversions())
    }

    pub fn with_max_concurrent(max_concurrent: usize) -> Self {
        let clamped = max_concurrent.clamp(1, 8);
        let (tx, _) = broadcast::channel(256);
        Self {
            tx,
            in_flight: Arc::new(Mutex::new(HashMap::new())),
            latest_status: Arc::new(Mutex::new(HashMap::new())),
            concurrency_limit: Arc::new(Semaphore::new(clamped)),
            max_concurrent: clamped,
        }
    }

    pub fn max_concurrent(&self) -> usize {
        self.max_concurrent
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
                let semaphore_clone = self.concurrency_limit.clone();
                let key_clone = key.clone();
                let study_id_clone = study_id.clone();
                let series_uid_clone = series_uid.clone();

                tokio::spawn(async move {
                    let _permit = match semaphore_clone.acquire_owned().await {
                        Ok(permit) => permit,
                        Err(_) => {
                            let _ = watch_tx.send(Some(Err(
                                "Conversion concurrency limiter closed".to_string(),
                            )));
                            in_flight_clone.lock().await.remove(&key_clone);
                            return;
                        }
                    };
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
        pool: &sqlx::PgPool,
        study_id: i64,
        study_dir: PathBuf,
        series: SeriesInfo,
        quality: QualityPreset,
    ) -> JobOutcome {
        let uid = series.series_uid.clone();
        let outcome = self
            .convert(study_id.to_string(), study_dir.clone(), series, quality)
            .await;
        if let Err(reason) = &outcome {
            tracing::warn!(study_id, quality = quality.as_str(), error = %reason, "Volume conversion failed");
        }
        // A failed optional alternate quality does not settle the upload job.
        if outcome.is_ok() || quality == QualityPreset::Standard {
            if let Err(error) =
                record_result(pool, study_id, &study_dir, &uid, outcome.is_ok()).await
            {
                tracing::warn!(study_id, %error, "Could not save volume conversion status");
            }
        }
        outcome
    }

    async fn convert(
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::time::Duration;

    #[tokio::test]
    async fn conversion_manager_enforces_global_concurrency_bound() {
        let manager = ConversionManager::with_max_concurrent(1);
        assert_eq!(manager.max_concurrent(), 1);

        let running = Arc::new(AtomicUsize::new(0));
        let peak = Arc::new(AtomicUsize::new(0));

        let mut handles = Vec::new();
        for idx in 0..3 {
            let mgr = manager.clone();
            let running = running.clone();
            let peak = peak.clone();
            handles.push(tokio::spawn(async move {
                mgr.run_singleflight(
                    format!("study_{idx}"),
                    format!("series_{idx}"),
                    QualityPreset::Standard,
                    move |_| {
                        let current = running.fetch_add(1, Ordering::SeqCst) + 1;
                        peak.fetch_max(current, Ordering::SeqCst);
                        std::thread::sleep(Duration::from_millis(25));
                        running.fetch_sub(1, Ordering::SeqCst);
                        Err("synthetic_done".to_string())
                    },
                )
                .await
            }));
        }

        for h in handles {
            let res = h.await.unwrap();
            assert_eq!(res.unwrap_err(), "synthetic_done");
        }
        assert_eq!(peak.load(Ordering::SeqCst), 1);
    }
}

#[cfg(test)]
mod volume_status_tests {
    use super::*;

    fn pending() -> SeriesStates {
        ["first", "second"]
            .into_iter()
            .map(|key| (key.to_string(), "processing".to_string()))
            .collect()
    }

    #[test]
    fn sibling_completion_does_not_hide_failure_in_either_order() {
        for failed_first in [true, false] {
            let mut states = pending();
            assert_eq!(
                apply_result(&mut states, "first", !failed_first),
                Some("processing")
            );
            assert_eq!(
                apply_result(&mut states, "second", failed_first),
                Some("error")
            );
            let failed = if failed_first { "first" } else { "second" };
            assert_eq!(apply_result(&mut states, failed, true), Some("ready"));
            assert_eq!(apply_result(&mut states, failed, true), None);
        }
    }

    #[test]
    fn unknown_series_and_stale_failures_do_not_overwrite_success() {
        let mut states = pending();
        assert_eq!(apply_result(&mut states, "other", true), None);
        assert_eq!(apply_result(&mut states, "first", true), Some("processing"));
        assert_eq!(apply_result(&mut states, "first", false), None);
        assert_eq!(apply_result(&mut states, "second", true), Some("ready"));
    }
}
