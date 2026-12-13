use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

use chrono::Utc;
use serde_json::Value;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use xcore_imaging::vti::{ConvertedVolume, QualityPreset};
use xcore_server::config::ServerConfig;
use xcore_server::conversion::{ConversionEvent, ConversionManager};
use xcore_server::{build_router, AppState};

fn test_config() -> ServerConfig {
    ServerConfig {
        port: 0,
        database_url: None,
        storage_root: PathBuf::from("./uploads"),
        jwt_secret: "ws-test-secret".to_string(),
        allowed_origins: vec!["http://localhost:5174".to_string()],
        embed_frame_ancestors: "'self'".to_string(),
        frontend_dist_dir: None,
    }
}

#[tokio::test]
async fn singleflight_deduplicates_concurrent_conversion_jobs() {
    let manager = ConversionManager::new();
    let executions = Arc::new(AtomicUsize::new(0));

    let mut handles = Vec::new();
    for _ in 0..4 {
        let mgr = manager.clone();
        let counter = executions.clone();
        handles.push(tokio::spawn(async move {
            mgr.run_singleflight(
                "study-42".to_string(),
                "1.2.3.ct".to_string(),
                QualityPreset::Standard,
                move |_tx| {
                    counter.fetch_add(1, Ordering::SeqCst);
                    std::thread::sleep(Duration::from_millis(80));
                    Ok(ConvertedVolume {
                        series_uid: "1.2.3.ct".to_string(),
                        vti_path: PathBuf::from("/tmp/volume_1_2_3_ct.vti"),
                        raw_path: PathBuf::from("/tmp/volume_1_2_3_ct.raw"),
                        meta_path: PathBuf::from("/tmp/volume_1_2_3_ct.meta.json"),
                        dimensions: [4, 4, 4],
                        spacing: [0.5, 0.5, 0.5],
                        origin: [0.0, 0.0, 0.0],
                    })
                },
            )
            .await
        }));
    }

    for handle in handles {
        let outcome = handle.await.unwrap().unwrap();
        assert_eq!(outcome.series_uid, "1.2.3.ct");
    }

    assert_eq!(
        executions.load(Ordering::SeqCst),
        1,
        "singleflight must execute the conversion job exactly once"
    );
}

#[tokio::test]
async fn websocket_conversion_status_streams_json_events() {
    let state = AppState::new(test_config(), None);
    let conversions = state.conversions.clone();
    let app = build_router(state);

    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let server = tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });

    let mut stream = TcpStream::connect(addr).await.unwrap();
    let handshake = format!(
        "GET /ws/conversion-status HTTP/1.1\r\n\
         Host: {addr}\r\n\
         Upgrade: websocket\r\n\
         Connection: Upgrade\r\n\
         Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\
         Sec-WebSocket-Version: 13\r\n\r\n"
    );
    stream.write_all(handshake.as_bytes()).await.unwrap();

    // Read HTTP 101 Switching Protocols response
    let mut header_buf = vec![0u8; 512];
    let n = stream.read(&mut header_buf).await.unwrap();
    let resp_str = String::from_utf8_lossy(&header_buf[..n]);
    assert!(
        resp_str.contains("101 Switching Protocols"),
        "expected 101 upgrade, got: {resp_str}"
    );

    // Emit a conversion progress event and read the RFC 6455 text frame
    tokio::time::sleep(Duration::from_millis(30)).await;
    conversions
        .emit(ConversionEvent {
            study_id: "study-ws-1".to_string(),
            series_uid: Some("1.2.3.ct".to_string()),
            status: "converting".to_string(),
            stage: Some("compressing_vti".to_string()),
            progress: 65,
            message: None,
            error: None,
            updated_at: Utc::now(),
        })
        .await;

    let mut frame_head = [0u8; 2];
    stream.read_exact(&mut frame_head).await.unwrap();
    assert_eq!(frame_head[0] & 0x0f, 0x1, "expected text frame opcode");
    let mut payload_len = (frame_head[1] & 0x7f) as usize;
    if payload_len == 126 {
        let mut ext = [0u8; 2];
        stream.read_exact(&mut ext).await.unwrap();
        payload_len = u16::from_be_bytes(ext) as usize;
    }
    let mut payload = vec![0u8; payload_len];
    stream.read_exact(&mut payload).await.unwrap();

    let json: Value = serde_json::from_slice(&payload).unwrap();
    assert_eq!(json["studyId"], "study-ws-1");
    assert_eq!(json["status"], "converting");
    assert_eq!(json["progress"], 65);

    server.abort();
}
