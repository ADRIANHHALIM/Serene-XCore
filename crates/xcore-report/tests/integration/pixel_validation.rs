use std::io::Cursor;

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use image::{ImageBuffer, ImageFormat, Luma, Rgb};
use serde_json::json;
use uuid::Uuid;
use xcore_domain::models::{ReportPreflightStatus, StructuredFinding};
use xcore_report::fingerprint::{
    compute_analysis_fingerprint, normalize_render_metadata, resolve_render_freshness,
    FingerprintAnnotation, FingerprintItem, RenderMetadataContext,
};
use xcore_report::pixel_validator::decode_and_validate_data_url;

fn encode_png_data_url(img: &ImageBuffer<Luma<u8>, Vec<u8>>) -> String {
    let mut buf = Cursor::new(Vec::new());
    img.write_to(&mut buf, ImageFormat::Png).unwrap();
    format!(
        "data:image/png;base64,{}",
        STANDARD.encode(buf.into_inner())
    )
}

fn synthetic_radiograph(width: u32, height: u32) -> ImageBuffer<Luma<u8>, Vec<u8>> {
    ImageBuffer::from_fn(width, height, |x, y| {
        let fx = (x as f64) / (width as f64);
        let fy = (y as f64) / (height as f64);
        let wave = ((fx * 19.0).sin() * 45.0 + (fy * 13.0).cos() * 45.0 + 125.0).clamp(15.0, 240.0);
        let detail = (((x * 7 + y * 13) % 31) as f64) - 15.0;
        Luma([(wave + detail).clamp(0.0, 255.0) as u8])
    })
}

#[test]
fn valid_synthetic_radiograph_passes_pixel_validation() {
    let img = synthetic_radiograph(320, 320);
    let data_url = encode_png_data_url(&img);

    let validated = decode_and_validate_data_url(&data_url).expect("valid radiograph should pass");
    assert_eq!(validated.width, 320);
    assert_eq!(validated.height, 320);
    assert_eq!(validated.mime_type, "image/png");
    assert_eq!(validated.checksum.len(), 64);
    assert!(validated.validation.variance >= 6.0);
    assert!(validated.validation.entropy >= 0.55);
    assert!(validated.validation.content_bbox_fraction > 0.5);
}

#[test]
fn all_black_and_all_white_renders_are_rejected() {
    let black = ImageBuffer::from_pixel(300, 300, Luma([0u8]));
    let err_black = decode_and_validate_data_url(&encode_png_data_url(&black)).unwrap_err();
    assert_eq!(err_black.status, 400);
    assert!(
        matches!(
            err_black.code,
            "render_nearly_uniform" | "render_file_too_small"
        ),
        "unexpected error code: {}",
        err_black.code
    );

    let white = ImageBuffer::from_pixel(300, 300, Luma([255u8]));
    let err_white = decode_and_validate_data_url(&encode_png_data_url(&white)).unwrap_err();
    assert_eq!(err_white.status, 400);
    assert!(
        matches!(
            err_white.code,
            "render_nearly_uniform" | "render_file_too_small"
        ),
        "unexpected error code: {}",
        err_white.code
    );
}

#[test]
fn low_resolution_and_spoofed_mime_are_rejected() {
    let small = synthetic_radiograph(128, 128);
    let err_small = decode_and_validate_data_url(&encode_png_data_url(&small)).unwrap_err();
    assert_eq!(err_small.code, "render_resolution_too_low");

    let valid = synthetic_radiograph(300, 300);
    let mut png_bytes = Cursor::new(Vec::new());
    valid.write_to(&mut png_bytes, ImageFormat::Png).unwrap();
    let spoofed_jpeg = format!(
        "data:image/jpeg;base64,{}",
        STANDARD.encode(png_bytes.into_inner())
    );
    let err_mime = decode_and_validate_data_url(&spoofed_jpeg).unwrap_err();
    assert_eq!(err_mime.code, "render_mime_mismatch");
}

#[test]
fn empty_black_area_dominant_render_is_rejected() {
    // 320x320 image with >94% pure black and only a tiny 30x30 noisy square in the corner
    let img = ImageBuffer::from_fn(320, 320, |x, y| {
        if x < 30 && y < 30 {
            Rgb([((x * 9 + y * 5) % 200 + 30) as u8, 120, 180])
        } else {
            Rgb([0, 0, 0])
        }
    });
    let mut buf = Cursor::new(Vec::new());
    img.write_to(&mut buf, ImageFormat::Png).unwrap();
    let data_url = format!(
        "data:image/png;base64,{}",
        STANDARD.encode(buf.into_inner())
    );

    let err = decode_and_validate_data_url(&data_url).unwrap_err();
    assert_eq!(err.status, 400);
    assert!(
        matches!(
            err.code,
            "render_empty_area_dominant" | "render_nearly_uniform"
        ),
        "expected empty/uniform rejection, got {}",
        err.code
    );
}

#[test]
fn fingerprint_is_deterministic_and_freshness_tracks_staleness() {
    let item_id = Uuid::new_v4();
    let item = FingerprintItem {
        id: item_id,
        study_id: 42,
        series_uid: "1.2.3.4".to_string(),
        sop_instance_uid: Some("1.2.3.4.5".to_string()),
        instance_number: Some(1),
        frame_index: None,
        image_index: Some(0),
        source_instance_key: "sop:1.2.3.4.5".to_string(),
        viewer_type: "2d".to_string(),
        radiograph_type: "PERIAPICAL".to_string(),
        tooth_numbers: vec!["11".to_string()],
        findings: Some("Apical radiolucency".to_string()),
        structured_findings: vec![StructuredFinding {
            id: Uuid::new_v4(),
            marker_number: 1,
            region: Some("anterior maxilla".to_string()),
            tooth_numbers: vec!["11".to_string()],
            title: Some("Periapical radiolucency".to_string()),
            description: "Well-defined apical lesion".to_string(),
            annotation_id: "ann-1".to_string(),
            annotation_type: Some("circle".to_string()),
            measurement_id: None,
            display_order: 0,
        }],
    };

    let ann_a = FingerprintAnnotation {
        id: "ann-1".to_string(),
        annotation_type: "circle".to_string(),
        coordinates: json!({"y": 0.5, "x": 0.3}),
        label: Some("Lesion".to_string()),
        color: Some("#ef4444".to_string()),
        metadata: json!({"b": 2, "a": 1}),
        slice_axis: None,
        slice_index: None,
    };
    let ann_b = FingerprintAnnotation {
        coordinates: json!({"x": 0.3, "y": 0.5}),
        metadata: json!({"a": 1, "b": 2}),
        ..ann_a.clone()
    };

    let fp1 = compute_analysis_fingerprint(&item, &[ann_a.clone()]);
    let fp2 = compute_analysis_fingerprint(&item, &[ann_b]);
    assert_eq!(fp1, fp2, "key order must not affect canonical fingerprint");

    let missing = resolve_render_freshness(&item, &[ann_a.clone()], None, None);
    assert_eq!(missing.status, ReportPreflightStatus::Missing);
    assert!(!missing.ready);

    let ready = resolve_render_freshness(&item, &[ann_a.clone()], Some(&fp1), None);
    assert_eq!(ready.status, ReportPreflightStatus::Ready);
    assert!(ready.ready);

    let stale = resolve_render_freshness(&item, &[ann_a], Some("deadbeef"), None);
    assert_eq!(stale.status, ReportPreflightStatus::Stale);
    assert!(!stale.ready);

    let meta_err = normalize_render_metadata(
        &json!({"report_render_version": 2, "marker_count": 0}),
        &RenderMetadataContext {
            item_id,
            study_id: 42,
            series_uid: "1.2.3.4",
            source_instance_key: "sop:1.2.3.4.5",
            viewer_type: "2d",
            render_type: "ANNOTATED",
            structured_findings_count: 1,
        },
    )
    .unwrap_err();
    assert_eq!(meta_err.code, "render_marker_count_mismatch");
}
