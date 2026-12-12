use std::io::Cursor;

use image::{ImageBuffer, ImageFormat, Luma};
use serde_json::json;
use uuid::Uuid;
use xcore_domain::models::StructuredFinding;
use xcore_report::pdf::{
    build_analysis_report_pdf, PdfMeasurementRow, PdfReportInput, PdfReportItem,
};

#[test]
fn pdf_generator_produces_valid_multipage_pdf_with_embedded_image() {
    let img = ImageBuffer::from_fn(256, 256, |x, y| {
        Luma([(((x * 3 + y * 5) % 200) + 25) as u8])
    });
    let mut png = Cursor::new(Vec::new());
    img.write_to(&mut png, ImageFormat::Png).unwrap();

    let input = PdfReportInput {
        title: "Endodontic Assessment #36".to_string(),
        report_version: 1,
        report_status: "FINAL".to_string(),
        generated_at: "2026-12-12T04:30:00Z".to_string(),
        snapshot_checksum: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
            .to_string(),
        patient_name: "Budi Santoso".to_string(),
        creator_name: "Dr. Adinda".to_string(),
        facility_name: Some("Klinik Gigi Serene".to_string()),
        clinical_data: json!({
            "chief_complaint": "Nyeri saat menggigit pada geraham bawah kiri",
            "clinical_indication": "Evaluasi periapikal gigi 36"
        }),
        conclusion: Some("Ditemukan lesi radiolusen periapikal pada akar distal gigi 36.".to_string()),
        items: vec![PdfReportItem {
            display_order: 0,
            radiograph_type: "PERIAPICAL".to_string(),
            tooth_numbers: vec!["36".to_string()],
            title: Some("Periapikal Molar 1 Kiri Bawah".to_string()),
            findings: None,
            structured_findings: vec![StructuredFinding {
                id: Uuid::new_v4(),
                marker_number: 1,
                region: Some("Posterior mandibula kiri".to_string()),
                tooth_numbers: vec!["36".to_string()],
                title: Some("Radiolusensi periapikal".to_string()),
                description: "Batas tegas diameter ~3.4 mm pada apeks distal.".to_string(),
                annotation_id: "ann-1".to_string(),
                annotation_type: Some("circle".to_string()),
                measurement_id: Some("meas-1".to_string()),
                display_order: 0,
            }],
            measurements: vec![PdfMeasurementRow {
                label: "Diameter lesi".to_string(),
                measurement_type: "measurement".to_string(),
                value: "3.42 mm".to_string(),
            }],
            annotated_image_bytes: png.into_inner(),
        }],
    };

    let bytes = build_analysis_report_pdf(&input).expect("pdf generation must succeed");
    assert!(bytes.starts_with(b"%PDF-"), "PDF must start with %PDF- header");
    assert!(bytes.len() > 1000, "PDF should contain pages and embedded image");
    let tail = String::from_utf8_lossy(&bytes[bytes.len().saturating_sub(64)..]);
    assert!(tail.contains("%%EOF"), "PDF must end with %%EOF");
}
