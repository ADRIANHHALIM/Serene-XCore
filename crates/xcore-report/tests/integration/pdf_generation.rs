use std::collections::BTreeMap;
use std::io::Cursor;

use image::{ImageBuffer, ImageFormat, Luma};
use serde_json::json;
use uuid::Uuid;
use xcore_domain::models::StructuredFinding;
use xcore_report::pdf::{
    build_analysis_report_pdf, fit_image_rect, wrap_text_to_width, PdfMeasurementRow,
    PdfReportInput, PdfReportItem, A4_HEIGHT, A4_WIDTH, CONTENT_WIDTH, MARGIN_RIGHT, MARGIN_X,
};

fn make_png(width: u32, height: u32, seed: u32) -> Vec<u8> {
    let img = ImageBuffer::from_fn(width, height, |x, y| {
        Luma([(((x * 3 + y * 5 + seed * 17) % 200) + 25) as u8])
    });
    let mut png = Cursor::new(Vec::new());
    img.write_to(&mut png, ImageFormat::Png).unwrap();
    png.into_inner()
}

fn count_pdf_pages(pdf_bytes: &[u8]) -> usize {
    let text = String::from_utf8_lossy(pdf_bytes);
    text.matches("/Type /Page\n").count()
        + text.matches("/Type /Page ").count()
        + text.matches("/Type /Page/").count()
        + text.matches("/Type /Page>").count()
}

#[test]
fn pdf_generator_produces_valid_multipage_pdf_with_embedded_image() {
    let png = make_png(256, 256, 1);
    let clean_png = make_png(256, 256, 2);

    let mut severities = BTreeMap::new();
    severities.insert("ann-1".to_string(), "S2".to_string());

    let input = PdfReportInput {
        title: "Endodontic Assessment #36".to_string(),
        report_number: "4DD5435B/1".to_string(),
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
        conclusion: Some(
            "Ditemukan lesi radiolusen periapikal pada akar distal gigi 36.".to_string(),
        ),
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
            annotated_image_bytes: png,
            clean_image_bytes: Some(clean_png),
            finding_severities: severities,
        }],
        ..Default::default()
    };

    let bytes = build_analysis_report_pdf(&input).expect("pdf generation must succeed");
    assert!(
        bytes.starts_with(b"%PDF-"),
        "PDF must start with %PDF- header"
    );
    assert!(
        bytes.len() > 1000,
        "PDF should contain pages and embedded image"
    );
    let tail = String::from_utf8_lossy(&bytes[bytes.len().saturating_sub(64)..]);
    assert!(tail.contains("%%EOF"), "PDF must end with %%EOF");

    let text = String::from_utf8_lossy(&bytes);
    assert!(
        text.contains("0123456789abcdef"),
        "PDF must embed SHA-256 checksum prefix"
    );
    assert!(
        text.contains("LAPORAN ANALISIS RADIOGRAFI KLINIS") && !text.contains("DRAF"),
        "a final report carries its title without the draft mark"
    );
    assert!(
        text.contains("Radiografi periapikal: Periapikal Molar 1 Kiri Bawah"),
        "every figure has a caption"
    );
    assert!(text.contains("sedang (S2)"), "a chosen severity is named");
    assert!(
        text.contains("Halaman 1 dari 2"),
        "PDF must stamp an accurate page count"
    );
    assert!(
        text.contains("Halaman 2 dari 2"),
        "PDF must stamp an accurate page count"
    );
}

#[test]
fn pdf_layout_handles_landscape_panoramic_portrait_periapical_and_long_multipage_findings() {
    // 1. Aspect ratio & strict A4 containment check for wide Panoramic & tall Periapical
    let pano_rect = fit_image_rect(2400, 1100, MARGIN_X, 100.0, CONTENT_WIDTH, 200.0);
    assert!(pano_rect.x >= MARGIN_X - 1e-3);
    assert!(pano_rect.x + pano_rect.width <= A4_WIDTH - MARGIN_RIGHT + 1e-3);
    assert!(pano_rect.y >= 100.0 - 1e-3);
    assert!(pano_rect.y + pano_rect.height <= 300.0 + 1e-3);
    let pano_ratio = pano_rect.width / pano_rect.height;
    assert!(
        (pano_ratio - (2400.0 / 1100.0)).abs() < 0.02,
        "panoramic aspect ratio must be preserved"
    );

    let pa_rect = fit_image_rect(600, 900, MARGIN_X, 100.0, CONTENT_WIDTH * 0.48, 245.0);
    assert!(pa_rect.x >= MARGIN_X - 1e-3);
    assert!(pa_rect.x + pa_rect.width <= A4_WIDTH - MARGIN_RIGHT + 1e-3);
    assert!(pa_rect.height <= 245.0 + 1e-3);
    let pa_ratio = pa_rect.width / pa_rect.height;
    assert!(
        (pa_ratio - (600.0 / 900.0)).abs() < 0.02,
        "periapical aspect ratio must be preserved"
    );

    // 2. Wrapping safely splits long descriptions and unbroken tokens
    let wrapped = wrap_text_to_width(
        "Evaluasi radiolusensi periapikal dengan batas tegas dan token sangat panjang 1.2.392.200036.9133.3.1.127919.4.20240117102857379.9999999999999999999999999",
        240.0,
        8.5,
        false,
    );
    assert!(
        wrapped.len() >= 3,
        "long text and unbroken UID must wrap onto multiple lines"
    );

    // 3. Multi-item report with panoramic + portrait + 12 verbose findings forcing multi-page overflow
    let pano_png = make_png(640, 280, 3);
    let pano_clean = make_png(640, 280, 4);
    let pa_png = make_png(260, 380, 5);
    let pa_clean = make_png(260, 380, 6);

    let mut severities = BTreeMap::new();
    let long_findings: Vec<StructuredFinding> = (1..=12)
        .map(|i| {
            let ann_id = format!("ann-{i}");
            severities.insert(ann_id.clone(), if i % 3 == 0 { "S3" } else if i % 2 == 0 { "S2" } else { "S1" }.to_string());
            StructuredFinding {
                id: Uuid::new_v4(),
                marker_number: i,
                region: Some(format!("Regio posterior #{i}")),
                tooth_numbers: vec![format!("{}", 30 + ((i % 8) + 1))],
                title: Some(format!("Temuan klinis terperinci nomor {i}")),
                description: format!(
                    "Uraian klinis komprehensif ke-{i}: tampak penurunan densitas tulang alveolar vertikal sekitar 3.2 mm disertai penebalan ligamen periodontal dan perubahan lamina dura yang memerlukan evaluasi endodontik lanjutan."
                ),
                annotation_id: ann_id,
                annotation_type: Some("arrow".to_string()),
                measurement_id: None,
                display_order: i - 1,
            }
        })
        .collect();

    let input = PdfReportInput {
        title: "Comprehensive Multi-Radiograph Assessment".to_string(),
        report_number: "4DD5435B/2".to_string(),
        report_version: 2,
        report_status: "FINAL".to_string(),
        generated_at: "2026-12-13T11:30:00Z".to_string(),
        snapshot_checksum: "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210"
            .to_string(),
        patient_name: "Siti Rahmawati".to_string(),
        creator_name: "Drg. Hendra Wijaya, Sp.KG".to_string(),
        facility_name: Some("RSGM Serene Dental Center".to_string()),
        clinical_data: json!({
            "chief_complaint": "Keluhan ngilu kronis bilateral pada regio molar rahang bawah saat mengunyah makanan keras.",
            "clinical_indication": "Evaluasi panoramik menyeluruh dan konfirmasi periapikal untuk perencanaan perawatan saluran akar serta evaluasi tulang pendukung.",
            "clinical_notes": "Pasien melaporkan riwayat tumpatan dalam 2 tahun lalu tanpa perawatan saluran akar sebelumnya."
        }),
        conclusion: Some(
            "Rekomendasi perawatan meliputi terapi endodontik gigi 36, evaluasi restorasi koronal, serta kontrol radiografis berkala dalam 6 bulan untuk memantau regenerasi tulang periapikal."
                .to_string(),
        ),
        items: vec![
            PdfReportItem {
                display_order: 0,
                radiograph_type: "PANORAMIC".to_string(),
                tooth_numbers: vec!["36".to_string(), "46".to_string()],
                title: Some("Panoramik Digital Awal".to_string()),
                findings: None,
                structured_findings: long_findings,
                measurements: vec![
                    PdfMeasurementRow {
                        label: "Panjang saluran akar mesial gigi 36".to_string(),
                        measurement_type: "distance_2d".to_string(),
                        value: "19.45 mm".to_string(),
                    },
                    PdfMeasurementRow {
                        label: "Kedalaman defek tulang vertikal".to_string(),
                        measurement_type: "distance_2d".to_string(),
                        value: "3.20 mm".to_string(),
                    },
                ],
                annotated_image_bytes: pano_png,
                clean_image_bytes: Some(pano_clean),
                finding_severities: severities,
            },
            PdfReportItem {
                display_order: 1,
                radiograph_type: "PERIAPICAL".to_string(),
                tooth_numbers: vec!["11".to_string(), "21".to_string()],
                title: Some("Periapikal Anterior Maksila".to_string()),
                findings: None,
                structured_findings: vec![StructuredFinding {
                    id: Uuid::new_v4(),
                    marker_number: 1,
                    region: Some("Anterior maksila".to_string()),
                    tooth_numbers: vec!["11".to_string()],
                    title: Some("Apeks utuh".to_string()),
                    description: "Lamina dura tampak kontinyu tanpa lesi radiolusen periapikal.".to_string(),
                    annotation_id: "ann-pa-1".to_string(),
                    annotation_type: Some("circle".to_string()),
                    measurement_id: None,
                    display_order: 0,
                }],
                measurements: vec![],
                annotated_image_bytes: pa_png,
                clean_image_bytes: Some(pa_clean),
                finding_severities: BTreeMap::from([("ann-pa-1".to_string(), "S1".to_string())]),
            },
        ],
        ..Default::default()
    };

    let bytes = build_analysis_report_pdf(&input).expect("multi-page PDF must succeed");
    assert!(bytes.starts_with(b"%PDF-"));
    let tail = String::from_utf8_lossy(&bytes[bytes.len().saturating_sub(64)..]);
    assert!(tail.contains("%%EOF"));

    // 12 detailed findings on the panoramic item must naturally paginate beyond 3 pages (no silent truncation!)
    let page_count = count_pdf_pages(&bytes);
    assert!(
        page_count >= 4,
        "expected >= 4 pages with continuation pages for 12 findings, got {page_count}"
    );
    let text = String::from_utf8_lossy(&bytes);
    assert!(
        text.contains("fedcba9876543210"),
        "SHA-256 footer must be present"
    );
    assert!(
        text.contains("(gigi 36, 46)"),
        "teeth of the panoramic must appear in its caption"
    );
    assert!(
        text.contains("(gigi 11, 21)"),
        "teeth of the periapical must appear in its caption"
    );
    assert!(
        text.contains("Temuan klinis terperinci nomor 12"),
        "12th finding must NOT be truncated"
    );
    assert!(
        text.contains("19.45 mm"),
        "measurements after long findings must NOT be truncated"
    );
    assert!(
        text.contains(&format!("Halaman {page_count} dari {page_count}")),
        "last page footer must match total page count"
    );
    assert!(A4_HEIGHT > A4_WIDTH);
}

#[test]
fn pdf_generator_and_pixel_validator_support_lossless_webp_directly() {
    use base64::engine::general_purpose::STANDARD;
    use base64::Engine;
    use image::codecs::webp::WebPEncoder;
    use image::ExtendedColorType;
    use xcore_report::pixel_validator::decode_and_validate_data_url;

    // Synthesize a 320x256 radiograph-like image and encode as pure-Rust lossless WebP
    let mut rgb = Vec::with_capacity(320 * 256 * 3);
    for y in 0..256u32 {
        for x in 0..320u32 {
            let v = (((x * 160 / 320) + (y * 80 / 256)) ^ ((x / 8 + y / 8) & 15)) as u8;
            rgb.push(v);
            rgb.push(v);
            rgb.push(v);
        }
    }
    let mut webp_bytes = Vec::new();
    WebPEncoder::new_lossless(&mut webp_bytes)
        .encode(&rgb, 320, 256, ExtendedColorType::Rgb8)
        .expect("lossless webp encode");

    let data_url = format!("data:image/webp;base64,{}", STANDARD.encode(&webp_bytes));
    let validated =
        decode_and_validate_data_url(&data_url).expect("webp render must pass validation");
    assert_eq!(validated.mime_type, "image/webp");
    assert_eq!(validated.width, 320);
    assert_eq!(validated.height, 256);

    let input = PdfReportInput {
        title: "Lossless WebP Capture Report".to_string(),
        report_number: "4DD5435B/1".to_string(),
        report_version: 1,
        report_status: "FINAL".to_string(),
        generated_at: "2026-12-14T21:30:00Z".to_string(),
        snapshot_checksum: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
            .to_string(),
        patient_name: "Budi Santoso".to_string(),
        creator_name: "Dr. Adria".to_string(),
        facility_name: Some("Serene X-Core Clinic".to_string()),
        clinical_data: json!({}),
        conclusion: Some("WebP lossless embedded without PNG duplicate.".to_string()),
        items: vec![PdfReportItem {
            display_order: 0,
            radiograph_type: "BITEWING".to_string(),
            tooth_numbers: vec!["36".to_string(), "37".to_string()],
            title: Some("3D Ortho Virtual Bitewing".to_string()),
            findings: Some("No periapical radiolucency.".to_string()),
            structured_findings: vec![],
            measurements: vec![],
            annotated_image_bytes: webp_bytes.clone(),
            clean_image_bytes: Some(webp_bytes),
            finding_severities: BTreeMap::new(),
        }],
        ..Default::default()
    };

    let pdf = build_analysis_report_pdf(&input).expect("PDF with WebP must succeed");
    assert!(pdf.starts_with(b"%PDF-"));
    let tail = String::from_utf8_lossy(&pdf[pdf.len().saturating_sub(64)..]);
    assert!(tail.contains("%%EOF"));
}

/// What a workspace report looks like: many figures of one scan, one of them without a
/// finding, notes on what is still open, and no severity that nobody chose.
#[test]
fn a_draft_from_the_workspace_says_what_is_missing_and_numbers_across_figures() {
    let finding = |number: i32, tooth: &str, title: &str, description: &str| StructuredFinding {
        id: Uuid::new_v4(),
        marker_number: number,
        region: None,
        tooth_numbers: vec![tooth.to_string()],
        title: Some(title.to_string()),
        description: description.to_string(),
        annotation_id: format!("ann-{number}"),
        annotation_type: None,
        measurement_id: None,
        display_order: number,
    };
    let item =
        |title: &str, findings: Vec<StructuredFinding>, text: Option<&str>, w, h| PdfReportItem {
            display_order: 0,
            radiograph_type: "OTHER".to_string(),
            tooth_numbers: vec![],
            title: Some(title.to_string()),
            findings: text.map(ToString::to_string),
            structured_findings: findings,
            measurements: vec![],
            annotated_image_bytes: make_png(w, h, 7),
            clean_image_bytes: None,
            finding_severities: BTreeMap::new(),
        };
    let input = PdfReportInput {
        title: "Laporan CBCT".to_string(),
        report_number: "4DD5435B/1".to_string(),
        report_version: 1,
        report_status: "DRAFT".to_string(),
        generated_at: "22 Desember 2026, 14.05 WIB".to_string(),
        snapshot_checksum: "ab".repeat(32),
        patient_name: "Pasien Uji".to_string(),
        patient_record_number: Some("RM-001".to_string()),
        creator_name: "drg. Contoh".to_string(),
        clinical_data: json!({
            "technique": "CBCT, voxel 0,25 mm",
            "recommendation": "1. Bitewing regio 36.",
            "open_points": ["Implan 46: akar dan dinding tulang harus dilihat sendiri."]
        }),
        items: vec![
            item("Panoramik dari kurva", vec![], None, 600, 200),
            item(
                "Potongan melintang regio 46",
                vec![
                    finding(1, "46", "Tinggi tulang", "≈ 21,8 mm"),
                    finding(2, "46", "Lebar tulang", "6,5 mm"),
                ],
                None,
                300,
                420,
            ),
            item(
                "Rencana implan 46",
                vec![finding(3, "46", "Jarak", "8,0 mm")],
                Some("Implan Ø4,1 × 10 mm."),
                500,
                250,
            ),
        ],
        ..Default::default()
    };
    let bytes = build_analysis_report_pdf(&input).expect("draft must build");
    let text = String::from_utf8_lossy(&bytes);
    for expected in [
        "(DRAF)",
        "Draf, belum ditandatangani",
        "Pasien Uji, No. RM RM-001",
        "tidak dicatat",
        "Belum diisi.",
        "Perlu Diperiksa",
        "Saran",
        "Gambar 2. Potongan melintang regio 46",
        "Lebar tulang: 6,5 mm",
        "Halaman 1 dari",
    ] {
        assert!(text.contains(expected), "missing: {expected}");
    }
    assert!(!text.contains("Tingkat keparahan"));
}

fn compared(comparison: serde_json::Value) -> String {
    let input = PdfReportInput {
        title: "Laporan CBCT".to_string(),
        report_number: "4DD5435B/2".to_string(),
        report_version: 2,
        report_status: "DRAFT".to_string(),
        generated_at: "23 Desember 2026, 09.05 WIB".to_string(),
        snapshot_checksum: "cd".repeat(32),
        patient_name: "Pasien Uji".to_string(),
        creator_name: "drg. Contoh".to_string(),
        clinical_data: json!({ "comparison": comparison }),
        ..Default::default()
    };
    let bytes = build_analysis_report_pdf(&input).expect("report must build");
    String::from_utf8_lossy(&bytes).into_owned()
}

#[test]
fn two_examinations_are_set_side_by_side_from_the_older_to_the_newer() {
    let rows = json!([
        { "number": 1, "figure": 2, "teeth": [], "name": "Tebal isi sinus kiri", "older": "3,3 mm", "newer": "14,8 mm", "change": "+11,5 mm" },
        { "number": null, "figure": null, "teeth": ["36"], "name": "Lebar tulang", "older": "≈ 6,1 mm", "newer": "≈ 6,0 mm", "change": "≈ sama" }
    ]);
    let text = compared(json!({
        "older": "15 Jul 2025", "newer": "15 Okt 2025", "rows": rows,
        "note": "Kedua pemindaian disejajarkan otomatis."
    }));
    for expected in [
        "Perbandingan Antarpemeriksaan",
        "15 Jul 2025",
        "15 Okt 2025",
        "3,3 mm",
        "14,8 mm",
        "+11,5 mm",
        "gigi",
        "disejajarkan otomatis",
    ] {
        assert!(text.contains(expected), "missing: {expected}");
    }
    assert!(text.find("(3,3 mm)") < text.find("(14,8 mm)"));

    // Two scans of one day are told apart by more than a date, which no column can hold.
    let long = compared(json!({
        "older": "15 Agu 2025, voxel 0,25 mm", "newer": "15 Agu 2025, voxel 0,08 mm", "rows": rows
    }));
    assert!(long.contains("(Pertama)") && long.contains("Kedua: 15 Agu 2025, voxel 0,08 mm"));
}

#[test]
fn a_report_without_a_comparison_does_not_mention_one() {
    for nothing in [
        json!(null),
        json!({}),
        json!("teks"),
        json!({ "older": "15 Jul 2025", "newer": "15 Okt 2025", "rows": [] }),
        json!({ "older": "15 Jul 2025", "newer": "15 Okt 2025", "rows": [1, {}, { "name": " " }] }),
        json!({ "rows": [{ "name": "Jarak" }] }),
    ] {
        assert!(
            !compared(nothing.clone()).contains("Perbandingan"),
            "{nothing}"
        );
    }
}

#[test]
fn a_figure_of_both_examinations_names_both_values() {
    let finding = StructuredFinding {
        id: Uuid::new_v4(),
        marker_number: 1,
        region: None,
        tooth_numbers: vec![],
        title: Some("Tebal isi sinus".to_string()),
        description: "14,8 mm".to_string(),
        annotation_id: "ann-1".to_string(),
        annotation_type: None,
        measurement_id: None,
        display_order: 0,
    };
    let input = PdfReportInput {
        title: "Laporan CBCT".to_string(),
        report_status: "DRAFT".to_string(),
        snapshot_checksum: "ef".repeat(32),
        clinical_data: json!({ "comparison": {
            "older": "15 Jul 2025", "newer": "15 Okt 2025",
            "rows": [{ "number": 1, "figure": 1, "name": "Tebal isi sinus", "older": "3,3 mm", "newer": "14,8 mm", "change": "+11,5 mm" }]
        }}),
        items: vec![PdfReportItem {
            display_order: 0,
            radiograph_type: "OTHER".to_string(),
            tooth_numbers: vec![],
            title: Some("Koronal".to_string()),
            findings: None,
            structured_findings: vec![finding],
            measurements: vec![],
            annotated_image_bytes: make_png(600, 320, 3),
            clean_image_bytes: None,
            finding_severities: BTreeMap::new(),
        }],
        ..Default::default()
    };
    let bytes = build_analysis_report_pdf(&input).expect("report must build");
    let text = String::from_utf8_lossy(&bytes);
    assert!(text.contains("Tebal isi sinus: 3,3 mm, lalu 14,8 mm"));
}
