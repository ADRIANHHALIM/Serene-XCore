use std::io::Write;

use flate2::write::ZlibEncoder;
use flate2::Compression;
use pdf_writer::{Content, Filter, Finish, Name, Pdf, Rect, Ref, Str};
use serde_json::Value;
use xcore_domain::models::StructuredFinding;

use crate::error::ReportError;

const A4_WIDTH: f32 = 595.28;
const A4_HEIGHT: f32 = 841.89;
const MARGIN_X: f32 = 42.0;
const CONTENT_WIDTH: f32 = A4_WIDTH - (MARGIN_X * 2.0);

#[derive(Debug, Clone)]
pub struct PdfMeasurementRow {
    pub label: String,
    pub measurement_type: String,
    pub value: String,
}

#[derive(Debug, Clone)]
pub struct PdfReportItem {
    pub display_order: i32,
    pub radiograph_type: String,
    pub tooth_numbers: Vec<String>,
    pub title: Option<String>,
    pub findings: Option<String>,
    pub structured_findings: Vec<StructuredFinding>,
    pub measurements: Vec<PdfMeasurementRow>,
    pub annotated_image_bytes: Vec<u8>,
}

#[derive(Debug, Clone)]
pub struct PdfReportInput {
    pub title: String,
    pub report_version: i32,
    pub report_status: String,
    pub generated_at: String,
    pub snapshot_checksum: String,
    pub patient_name: String,
    pub creator_name: String,
    pub facility_name: Option<String>,
    pub clinical_data: Value,
    pub conclusion: Option<String>,
    pub items: Vec<PdfReportItem>,
}

struct EncodedImage {
    width: u32,
    height: u32,
    compressed_rgb: Vec<u8>,
}

fn encode_image_flate(bytes: &[u8]) -> Result<EncodedImage, ReportError> {
    let img = image::load_from_memory(bytes).map_err(|e| {
        ReportError::internal("pdf_image_decode_failed", format!("Failed to decode render image for PDF: {e}"))
    })?;
    let rgb = img.to_rgb8();
    let width = rgb.width();
    let height = rgb.height();
    let mut encoder = ZlibEncoder::new(Vec::new(), Compression::fast());
    encoder.write_all(rgb.as_raw()).map_err(|e| {
        ReportError::internal("pdf_image_compress_failed", format!("Failed to compress PDF image: {e}"))
    })?;
    let compressed_rgb = encoder.finish().map_err(|e| {
        ReportError::internal("pdf_image_compress_failed", format!("Failed to finalize PDF image: {e}"))
    })?;
    Ok(EncodedImage {
        width,
        height,
        compressed_rgb,
    })
}

fn sanitize_pdf_text(input: &str) -> Vec<u8> {
    input
        .chars()
        .map(|c| match c {
            '\u{2014}' | '\u{2013}' => b'-',
            '\u{2022}' | '\u{00B7}' => b'*',
            '\u{2018}' | '\u{2019}' => b'\'',
            '\u{201C}' | '\u{201D}' => b'"',
            '\u{00B2}' => b'2',
            c if (c as u32) >= 32 && (c as u32) <= 126 => c as u8,
            '\n' | '\r' | '\t' => b' ',
            _ => b'?',
        })
        .collect()
}

fn wrap_lines(text: &str, max_chars: usize) -> Vec<String> {
    let mut lines = Vec::new();
    for raw_para in text.lines() {
        let mut current = String::new();
        for word in raw_para.split_whitespace() {
            if current.is_empty() {
                current.push_str(word);
            } else if current.len() + 1 + word.len() <= max_chars {
                current.push(' ');
                current.push_str(word);
            } else {
                lines.push(current);
                current = word.to_string();
            }
        }
        if !current.is_empty() {
            lines.push(current);
        }
    }
    if lines.is_empty() {
        lines.push(String::new());
    }
    lines
}

fn draw_text(content: &mut Content, font: Name<'_>, size: f32, x: f32, y: f32, text: &str) {
    let bytes = sanitize_pdf_text(text);
    content.begin_text();
    content.set_font(font, size);
    content.next_line(x, y);
    content.show(Str(&bytes));
    content.end_text();
}

fn draw_header_and_footer(
    content: &mut Content,
    section: &str,
    version: i32,
    checksum: &str,
    page_num: usize,
    total_pages: usize,
) {
    let f_bold = Name(b"F2");
    let f_reg = Name(b"F1");

    content.set_fill_rgb(0.06, 0.16, 0.26);
    draw_text(content, f_bold, 9.0, MARGIN_X, A4_HEIGHT - 32.0, "X-CORE | CLINICAL IMAGING WORKSPACE");

    content.set_fill_rgb(0.38, 0.49, 0.60);
    draw_text(content, f_reg, 8.0, A4_WIDTH - MARGIN_X - 180.0, A4_HEIGHT - 32.0, section);

    content.set_stroke_rgb(0.85, 0.89, 0.93);
    content.set_line_width(0.8);
    content.move_to(MARGIN_X, A4_HEIGHT - 42.0);
    content.line_to(A4_WIDTH - MARGIN_X, A4_HEIGHT - 42.0);
    content.stroke();

    content.move_to(MARGIN_X, 42.0);
    content.line_to(A4_WIDTH - MARGIN_X, 42.0);
    content.stroke();

    let short_hash = &checksum[..checksum.len().min(16)];
    let footer = format!(
        "X-Core Analysis Report v{version} | SHA-256: {short_hash} | Page {page_num} of {total_pages}"
    );
    content.set_fill_rgb(0.38, 0.49, 0.60);
    draw_text(content, f_reg, 7.5, MARGIN_X, 26.0, &footer);
}

fn radiograph_label(radiograph_type: &str, teeth: &[String], idx: usize) -> String {
    let base = match radiograph_type {
        "PERIAPICAL" => "Periapical",
        "PANORAMIC" => "Panoramic",
        "BITEWING" => "Bitewing",
        "OCCLUSAL" => "Occlusal",
        "CEPHALOMETRIC" => "Cephalometric",
        _ => "Radiograph",
    };
    if teeth.is_empty() {
        format!("#{} {}", idx + 1, base)
    } else {
        format!("#{} {} (FDI: {})", idx + 1, base, teeth.join(", "))
    }
}

pub fn build_analysis_report_pdf(input: &PdfReportInput) -> Result<Vec<u8>, ReportError> {
    let mut encoded_images = Vec::with_capacity(input.items.len());
    for item in &input.items {
        encoded_images.push(encode_image_flate(&item.annotated_image_bytes)?);
    }

    let total_pages = 1 + input.items.len();

    let mut pdf = Pdf::new();
    let catalog_id = Ref::new(1);
    let pages_id = Ref::new(2);
    let font_regular_id = Ref::new(3);
    let font_bold_id = Ref::new(4);
    let mut next_id = 5i32;

    let mut page_ids = Vec::with_capacity(total_pages);
    let mut content_ids = Vec::with_capacity(total_pages);
    let mut image_ids = Vec::with_capacity(input.items.len());

    for _ in 0..total_pages {
        page_ids.push(Ref::new(next_id));
        next_id += 1;
        content_ids.push(Ref::new(next_id));
        next_id += 1;
    }
    for _ in 0..input.items.len() {
        image_ids.push(Ref::new(next_id));
        next_id += 1;
    }

    pdf.catalog(catalog_id).pages(pages_id);
    pdf.pages(pages_id)
        .kids(page_ids.iter().copied())
        .count(total_pages as i32);

    pdf.type1_font(font_regular_id).base_font(Name(b"Helvetica"));
    pdf.type1_font(font_bold_id)
        .base_font(Name(b"Helvetica-Bold"));

    // Page 1: Cover & Clinical Summary
    {
        let mut content = Content::new();
        draw_header_and_footer(
            &mut content,
            "Ringkasan Kasus",
            input.report_version,
            &input.snapshot_checksum,
            1,
            total_pages,
        );

        let f_reg = Name(b"F1");
        let f_bold = Name(b"F2");
        let mut y = A4_HEIGHT - 74.0;

        content.set_fill_rgb(0.05, 0.45, 0.56);
        draw_text(&mut content, f_bold, 8.5, MARGIN_X, y, "LAPORAN ANALISIS RADIOGRAFI");
        y -= 24.0;

        content.set_fill_rgb(0.06, 0.16, 0.26);
        draw_text(&mut content, f_bold, 18.0, MARGIN_X, y, &input.title);
        y -= 18.0;

        content.set_fill_rgb(0.38, 0.49, 0.60);
        let subtitle = format!(
            "Status: {}   |   Versi {}   |   Tanggal: {}",
            input.report_status, input.report_version, input.generated_at
        );
        draw_text(&mut content, f_reg, 9.5, MARGIN_X, y, &subtitle);
        y -= 26.0;

        // Metadata box
        let box_h = 84.0;
        content.set_fill_rgb(0.94, 0.96, 0.97);
        content.set_stroke_rgb(0.85, 0.89, 0.93);
        content.rect(MARGIN_X, y - box_h, CONTENT_WIDTH, box_h);
        content.fill_nonzero_and_stroke();

        let col2 = MARGIN_X + CONTENT_WIDTH / 2.0 + 10.0;
        let row1 = y - 22.0;
        let row2 = y - 54.0;

        content.set_fill_rgb(0.38, 0.49, 0.60);
        draw_text(&mut content, f_bold, 7.5, MARGIN_X + 12.0, row1, "PASIEN");
        draw_text(&mut content, f_bold, 7.5, col2, row1, "DOKTER / PEMBUAT ANALISIS");
        draw_text(&mut content, f_bold, 7.5, MARGIN_X + 12.0, row2, "FASILITAS");
        draw_text(&mut content, f_bold, 7.5, col2, row2, "JUMLAH RADIOGRAFI");

        content.set_fill_rgb(0.06, 0.16, 0.26);
        draw_text(&mut content, f_reg, 10.0, MARGIN_X + 12.0, row1 - 13.0, &input.patient_name);
        draw_text(&mut content, f_reg, 10.0, col2, row1 - 13.0, &input.creator_name);
        draw_text(
            &mut content,
            f_reg,
            10.0,
            MARGIN_X + 12.0,
            row2 - 13.0,
            input.facility_name.as_deref().unwrap_or("X-Core Standalone Workspace"),
        );
        draw_text(
            &mut content,
            f_reg,
            10.0,
            col2,
            row2 - 13.0,
            &format!("{} citra", input.items.len()),
        );
        y -= box_h + 26.0;

        // Clinical context
        content.set_fill_rgb(0.06, 0.16, 0.26);
        draw_text(&mut content, f_bold, 12.0, MARGIN_X, y, "Konteks Klinis");
        y -= 16.0;

        let clinical_fields = [
            ("chief_complaint", "Keluhan utama"),
            ("clinical_indication", "Indikasi klinis"),
            ("clinical_notes", "Catatan klinis"),
        ];
        let mut any_clinical = false;
        for (key, label) in clinical_fields {
            if let Some(val) = input.clinical_data.get(key).and_then(Value::as_str) {
                if !val.trim().is_empty() && y > 120.0 {
                    any_clinical = true;
                    content.set_fill_rgb(0.38, 0.49, 0.60);
                    draw_text(&mut content, f_bold, 8.5, MARGIN_X, y, label);
                    y -= 12.0;
                    content.set_fill_rgb(0.06, 0.16, 0.26);
                    for line in wrap_lines(val, 90) {
                        if y <= 100.0 {
                            break;
                        }
                        draw_text(&mut content, f_reg, 9.5, MARGIN_X, y, &line);
                        y -= 13.0;
                    }
                    y -= 4.0;
                }
            }
        }
        if !any_clinical {
            content.set_fill_rgb(0.38, 0.49, 0.60);
            draw_text(&mut content, f_reg, 9.0, MARGIN_X, y, "Belum ada konteks klinis yang dicatat.");
            y -= 18.0;
        }

        // Radiograph summary
        y -= 10.0;
        content.set_fill_rgb(0.06, 0.16, 0.26);
        draw_text(&mut content, f_bold, 12.0, MARGIN_X, y, "Ringkasan Radiografi");
        y -= 16.0;

        for (idx, item) in input.items.iter().enumerate() {
            if y <= 110.0 {
                break;
            }
            let lbl = radiograph_label(&item.radiograph_type, &item.tooth_numbers, idx);
            let title_suffix = item
                .title
                .as_deref()
                .filter(|t| !t.trim().is_empty())
                .map(|t| format!(" - {t}"))
                .unwrap_or_default();
            draw_text(
                &mut content,
                f_reg,
                9.5,
                MARGIN_X + 6.0,
                y,
                &format!("{lbl}{title_suffix} ({} temuan)", item.structured_findings.len()),
            );
            y -= 14.0;
        }

        // Conclusion
        if let Some(conclusion) = input.conclusion.as_deref().filter(|c| !c.trim().is_empty()) {
            if y > 100.0 {
                y -= 12.0;
                content.set_fill_rgb(0.06, 0.16, 0.26);
                draw_text(&mut content, f_bold, 12.0, MARGIN_X, y, "Kesimpulan");
                y -= 15.0;
                for line in wrap_lines(conclusion, 90) {
                    if y <= 60.0 {
                        break;
                    }
                    draw_text(&mut content, f_reg, 9.5, MARGIN_X, y, &line);
                    y -= 13.0;
                }
            }
        }

        let stream_bytes = content.finish();
        pdf.stream(content_ids[0], &stream_bytes);
        let mut page = pdf.page(page_ids[0]);
        page.parent(pages_id);
        page.media_box(Rect::new(0.0, 0.0, A4_WIDTH, A4_HEIGHT));
        page.contents(content_ids[0]);
        let mut resources = page.resources();
        let mut fonts = resources.fonts();
        fonts.pair(f_reg, font_regular_id);
        fonts.pair(f_bold, font_bold_id);
    }

    // Per-item pages
    for (idx, (item, encoded)) in input.items.iter().zip(encoded_images.iter()).enumerate() {
        let page_idx = idx + 1;
        let img_ref = image_ids[idx];
        let img_name = Name(b"Im1");

        let mut xobj = pdf.image_xobject(img_ref, &encoded.compressed_rgb);
        xobj.filter(Filter::FlateDecode);
        xobj.width(encoded.width as i32);
        xobj.height(encoded.height as i32);
        xobj.color_space().device_rgb();
        xobj.bits_per_component(8);
        xobj.finish();

        let label = radiograph_label(&item.radiograph_type, &item.tooth_numbers, idx);
        let mut content = Content::new();
        draw_header_and_footer(
            &mut content,
            &label,
            input.report_version,
            &input.snapshot_checksum,
            page_idx + 1,
            total_pages,
        );

        let f_reg = Name(b"F1");
        let f_bold = Name(b"F2");
        let mut y = A4_HEIGHT - 68.0;

        content.set_fill_rgb(0.06, 0.16, 0.26);
        draw_text(&mut content, f_bold, 14.0, MARGIN_X, y, &label);
        y -= 16.0;

        if let Some(title) = item.title.as_deref().filter(|t| !t.trim().is_empty()) {
            content.set_fill_rgb(0.38, 0.49, 0.60);
            draw_text(&mut content, f_reg, 9.5, MARGIN_X, y, title);
            y -= 14.0;
        }

        // Fit image into max box (CONTENT_WIDTH x 300)
        let max_w = CONTENT_WIDTH;
        let max_h = 300.0f32;
        let scale = (max_w / encoded.width as f32).min(max_h / encoded.height as f32);
        let draw_w = encoded.width as f32 * scale;
        let draw_h = encoded.height as f32 * scale;
        let img_x = MARGIN_X + (CONTENT_WIDTH - draw_w) / 2.0;
        let img_y = y - draw_h - 6.0;

        content.save_state();
        content.transform([draw_w, 0.0, 0.0, draw_h, img_x, img_y]);
        content.x_object(img_name);
        content.restore_state();

        y = img_y - 22.0;

        // Structured Findings
        content.set_fill_rgb(0.06, 0.16, 0.26);
        draw_text(&mut content, f_bold, 11.0, MARGIN_X, y, "Temuan Klinis");
        y -= 15.0;

        if item.structured_findings.is_empty() {
            content.set_fill_rgb(0.38, 0.49, 0.60);
            let fallback = item
                .findings
                .as_deref()
                .filter(|f| !f.trim().is_empty())
                .unwrap_or("Tidak ada temuan bernomor yang dicatat.");
            for line in wrap_lines(fallback, 90) {
                if y <= 60.0 {
                    break;
                }
                draw_text(&mut content, f_reg, 9.0, MARGIN_X, y, &line);
                y -= 13.0;
            }
        } else {
            for finding in &item.structured_findings {
                if y <= 72.0 {
                    break;
                }
                let loc = if !finding.tooth_numbers.is_empty() {
                    format!("Gigi {}", finding.tooth_numbers.join(", "))
                } else if let Some(region) = finding.region.as_deref().filter(|r| !r.is_empty()) {
                    region.to_string()
                } else {
                    "Regio tidak dicatat".to_string()
                };
                let title_prefix = finding
                    .title
                    .as_deref()
                    .filter(|t| !t.trim().is_empty())
                    .map(|t| format!("{t}. "))
                    .unwrap_or_default();
                let entry = format!(
                    "[#{}] {} - {}{}",
                    finding.marker_number, loc, title_prefix, finding.description
                );
                content.set_fill_rgb(0.06, 0.16, 0.26);
                for line in wrap_lines(&entry, 88) {
                    if y <= 60.0 {
                        break;
                    }
                    draw_text(&mut content, f_reg, 9.0, MARGIN_X + 4.0, y, &line);
                    y -= 13.0;
                }
                y -= 3.0;
            }
        }

        // Measurements table
        if !item.measurements.is_empty() && y > 96.0 {
            y -= 10.0;
            content.set_fill_rgb(0.06, 0.16, 0.26);
            draw_text(&mut content, f_bold, 11.0, MARGIN_X, y, "Pengukuran");
            y -= 15.0;

            content.set_fill_rgb(0.38, 0.49, 0.60);
            draw_text(&mut content, f_bold, 8.0, MARGIN_X, y, "LABEL");
            draw_text(&mut content, f_bold, 8.0, MARGIN_X + 220.0, y, "TIPE");
            draw_text(&mut content, f_bold, 8.0, MARGIN_X + 340.0, y, "NILAI");
            y -= 12.0;

            content.set_fill_rgb(0.06, 0.16, 0.26);
            for m in &item.measurements {
                if y <= 60.0 {
                    break;
                }
                draw_text(&mut content, f_reg, 8.5, MARGIN_X, y, &m.label);
                draw_text(&mut content, f_reg, 8.5, MARGIN_X + 220.0, y, &m.measurement_type);
                draw_text(&mut content, f_reg, 8.5, MARGIN_X + 340.0, y, &m.value);
                y -= 12.0;
            }
        }

        let stream_bytes = content.finish();
        pdf.stream(content_ids[page_idx], &stream_bytes);
        let mut page = pdf.page(page_ids[page_idx]);
        page.parent(pages_id);
        page.media_box(Rect::new(0.0, 0.0, A4_WIDTH, A4_HEIGHT));
        page.contents(content_ids[page_idx]);
        let mut resources = page.resources();
        let mut fonts = resources.fonts();
        fonts.pair(f_reg, font_regular_id);
        fonts.pair(f_bold, font_bold_id);
        fonts.finish();
        let mut xobjects = resources.x_objects();
        xobjects.pair(img_name, img_ref);
    }

    Ok(pdf.finish())
}
