use std::collections::BTreeMap;
use std::io::Write;

use flate2::write::ZlibEncoder;
use flate2::Compression;
use pdf_writer::{Content, Filter, Finish, Name, Pdf, Rect, Ref, Str};
use serde_json::Value;
use xcore_domain::models::StructuredFinding;

use crate::error::ReportError;

pub const A4_WIDTH: f32 = 595.28;
pub const A4_HEIGHT: f32 = 841.89;
pub const MARGIN_X: f32 = 42.0;
pub const CONTENT_WIDTH: f32 = A4_WIDTH - (MARGIN_X * 2.0);
const HEADER_LINE_Y: f32 = A4_HEIGHT - 44.0;
const BODY_TOP_Y: f32 = A4_HEIGHT - 64.0;
const FOOTER_LINE_Y: f32 = 44.0;
const BODY_BOTTOM_Y: f32 = 58.0;

const FONT_REGULAR: Name<'static> = Name(b"F1");
const FONT_BOLD: Name<'static> = Name(b"F2");

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ImageDrawRect {
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
}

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
    pub clean_image_bytes: Option<Vec<u8>>,
    pub finding_severities: BTreeMap<String, String>,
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
    xobj_ref: Ref,
}

struct PageBuffer {
    section: String,
    content: Content,
    images: Vec<(String, Ref)>,
}

struct ReportLayoutBuilder {
    pages: Vec<PageBuffer>,
    y: f32,
}

impl ReportLayoutBuilder {
    fn new(section: impl Into<String>) -> Self {
        Self {
            pages: vec![PageBuffer {
                section: section.into(),
                content: Content::new(),
                images: Vec::new(),
            }],
            y: BODY_TOP_Y,
        }
    }

    fn start_page(&mut self, section: impl Into<String>) {
        self.pages.push(PageBuffer {
            section: section.into(),
            content: Content::new(),
            images: Vec::new(),
        });
        self.y = BODY_TOP_Y;
    }

    fn current_content(&mut self) -> &mut Content {
        &mut self.pages.last_mut().expect("at least one page").content
    }

    fn register_image(&mut self, name: String, img_ref: Ref) {
        let page = self.pages.last_mut().expect("at least one page");
        if !page.images.iter().any(|(n, _)| n == &name) {
            page.images.push((name, img_ref));
        }
    }

    fn ensure_space(&mut self, needed_pt: f32, continuation_section: &str) -> bool {
        if self.y - needed_pt < BODY_BOTTOM_Y {
            self.start_page(continuation_section);
            return true;
        }
        false
    }
}

/// Computes an aspect-ratio-preserving destination rectangle centered inside the
/// target frame box, guaranteed never to distort or escape the box bounds.
pub fn fit_image_rect(
    img_w: u32,
    img_h: u32,
    box_x: f32,
    box_y: f32,
    box_w: f32,
    box_h: f32,
) -> ImageDrawRect {
    let iw = (img_w.max(1)) as f32;
    let ih = (img_h.max(1)) as f32;
    let bw = box_w.max(1.0);
    let bh = box_h.max(1.0);
    let scale = (bw / iw).min(bh / ih);
    let draw_w = (iw * scale).min(bw);
    let draw_h = (ih * scale).min(bh);
    let draw_x = box_x + (bw - draw_w) * 0.5;
    let draw_y = box_y + (bh - draw_h) * 0.5;
    ImageDrawRect {
        x: draw_x,
        y: draw_y,
        width: draw_w,
        height: draw_h,
    }
}

fn char_width_em(c: char, bold: bool) -> f32 {
    let base = match c {
        ' ' => 0.28,
        'i' | 'j' | 'l' | 'I' | '!' | '|' | '.' | ',' | ':' | ';' | '\'' => 0.28,
        'f' | 'r' | 't' | '(' | ')' | '[' | ']' | '-' | '/' => 0.34,
        'm' | 'w' | 'M' | 'W' | '@' | '%' => 0.84,
        'A'..='Z' => 0.67,
        '0'..='9' => 0.56,
        _ => 0.54,
    };
    if bold {
        base * 1.05
    } else {
        base
    }
}

fn estimate_text_width(text: &str, font_size: f32, bold: bool) -> f32 {
    text.chars()
        .map(|c| char_width_em(c, bold) * font_size)
        .sum()
}

/// Wraps text accurately to `max_width_pt` in Helvetica / Helvetica-Bold, safely
/// splitting overlong unbroken words so text never overflows column or A4 margins.
pub fn wrap_text_to_width(
    text: &str,
    max_width_pt: f32,
    font_size: f32,
    bold: bool,
) -> Vec<String> {
    let safe_max = max_width_pt.max(font_size * 2.0);
    let mut lines = Vec::new();
    let space_w = char_width_em(' ', bold) * font_size;

    for raw_para in text.lines() {
        let trimmed_para = raw_para.trim();
        if trimmed_para.is_empty() {
            if !lines.is_empty() {
                lines.push(String::new());
            }
            continue;
        }

        let mut current = String::new();
        let mut current_w = 0.0f32;

        for word in trimmed_para.split_whitespace() {
            let word_w = estimate_text_width(word, font_size, bold);
            if current.is_empty() {
                if word_w <= safe_max {
                    current.push_str(word);
                    current_w = word_w;
                } else {
                    // Break overlong unbroken token character by character
                    for ch in word.chars() {
                        let cw = char_width_em(ch, bold) * font_size;
                        if !current.is_empty() && current_w + cw > safe_max {
                            lines.push(std::mem::take(&mut current));
                            current_w = 0.0;
                        }
                        current.push(ch);
                        current_w += cw;
                    }
                }
            } else if current_w + space_w + word_w <= safe_max {
                current.push(' ');
                current.push_str(word);
                current_w += space_w + word_w;
            } else {
                lines.push(std::mem::take(&mut current));
                current_w = 0.0;
                if word_w <= safe_max {
                    current.push_str(word);
                    current_w = word_w;
                } else {
                    for ch in word.chars() {
                        let cw = char_width_em(ch, bold) * font_size;
                        if !current.is_empty() && current_w + cw > safe_max {
                            lines.push(std::mem::take(&mut current));
                            current_w = 0.0;
                        }
                        current.push(ch);
                        current_w += cw;
                    }
                }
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

fn encode_image_flate(bytes: &[u8], xobj_ref: Ref) -> Result<EncodedImage, ReportError> {
    let img = image::load_from_memory(bytes).map_err(|e| {
        ReportError::internal(
            "pdf_image_decode_failed",
            format!("Failed to decode render image for PDF: {e}"),
        )
    })?;
    let rgb = img.to_rgb8();
    let width = rgb.width();
    let height = rgb.height();
    let mut encoder = ZlibEncoder::new(Vec::new(), Compression::fast());
    encoder.write_all(rgb.as_raw()).map_err(|e| {
        ReportError::internal(
            "pdf_image_compress_failed",
            format!("Failed to compress PDF image: {e}"),
        )
    })?;
    let compressed_rgb = encoder.finish().map_err(|e| {
        ReportError::internal(
            "pdf_image_compress_failed",
            format!("Failed to finalize PDF image: {e}"),
        )
    })?;
    Ok(EncodedImage {
        width,
        height,
        compressed_rgb,
        xobj_ref,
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
            '\u{00B3}' => b'3',
            '\u{00D7}' => b'x',
            '\u{00D8}' => b'D',
            '\u{00B0}' => b'd',
            c if (c as u32) >= 32 && (c as u32) <= 126 => c as u8,
            '\n' | '\r' | '\t' => b' ',
            _ => b'?',
        })
        .collect()
}

fn draw_text(content: &mut Content, font: Name<'_>, size: f32, x: f32, y: f32, text: &str) {
    let bytes = sanitize_pdf_text(text);
    content.begin_text();
    content.set_font(font, size);
    content.next_line(x, y);
    content.show(Str(&bytes));
    content.end_text();
}

fn draw_text_right(
    content: &mut Content,
    font: Name<'_>,
    size: f32,
    right_x: f32,
    y: f32,
    text: &str,
    bold: bool,
) {
    let w = estimate_text_width(text, size, bold);
    let x = (right_x - w).max(MARGIN_X);
    draw_text(content, font, size, x, y, text);
}

fn draw_pill(
    content: &mut Content,
    x: f32,
    y: f32,
    width: f32,
    height: f32,
    fill_rgb: (f32, f32, f32),
    stroke_rgb: (f32, f32, f32),
    text_rgb: (f32, f32, f32),
    label: &str,
    font_size: f32,
) {
    content.set_fill_rgb(fill_rgb.0, fill_rgb.1, fill_rgb.2);
    content.set_stroke_rgb(stroke_rgb.0, stroke_rgb.1, stroke_rgb.2);
    content.set_line_width(0.65);
    content.rect(x, y, width, height);
    content.fill_nonzero_and_stroke();

    let text_w = estimate_text_width(label, font_size, true);
    let tx = x + ((width - text_w) * 0.5).max(3.0);
    let ty = y + (height - font_size) * 0.5 + 1.4;
    content.set_fill_rgb(text_rgb.0, text_rgb.1, text_rgb.2);
    draw_text(content, FONT_BOLD, font_size, tx, ty, label);
}

fn draw_header_and_footer(
    content: &mut Content,
    section: &str,
    version: i32,
    status: &str,
    checksum: &str,
    page_num: usize,
    total_pages: usize,
) {
    // Top subtle brand bar & header text
    content.set_fill_rgb(0.05, 0.45, 0.56);
    content.rect(MARGIN_X, A4_HEIGHT - 24.0, 26.0, 3.0);
    content.fill_nonzero();

    content.set_fill_rgb(0.07, 0.11, 0.16);
    draw_text(
        content,
        FONT_BOLD,
        8.5,
        MARGIN_X,
        A4_HEIGHT - 36.0,
        "X-CORE | CLINICAL IMAGING REPORT",
    );

    content.set_fill_rgb(0.36, 0.43, 0.52);
    let clipped_section: String = section.chars().take(54).collect();
    draw_text_right(
        content,
        FONT_REGULAR,
        8.0,
        A4_WIDTH - MARGIN_X,
        A4_HEIGHT - 36.0,
        &clipped_section,
        false,
    );

    content.set_stroke_rgb(0.82, 0.86, 0.90);
    content.set_line_width(0.75);
    content.move_to(MARGIN_X, HEADER_LINE_Y);
    content.line_to(A4_WIDTH - MARGIN_X, HEADER_LINE_Y);
    content.stroke();

    // Footer rule & immutable SHA-256 + Page X of Y
    content.set_stroke_rgb(0.82, 0.86, 0.90);
    content.set_line_width(0.75);
    content.move_to(MARGIN_X, FOOTER_LINE_Y);
    content.line_to(A4_WIDTH - MARGIN_X, FOOTER_LINE_Y);
    content.stroke();

    let short_hash = &checksum[..checksum.len().min(16)];
    let left_footer =
        format!("X-Core Analysis Report v{version} ({status}) | SHA-256: {short_hash}");
    let right_footer = format!("Page {page_num} of {total_pages}");
    content.set_fill_rgb(0.36, 0.43, 0.52);
    draw_text(content, FONT_REGULAR, 7.5, MARGIN_X, 27.0, &left_footer);
    draw_text_right(
        content,
        FONT_BOLD,
        7.5,
        A4_WIDTH - MARGIN_X,
        27.0,
        &right_footer,
        true,
    );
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

fn draw_section_heading(
    builder: &mut ReportLayoutBuilder,
    title: &str,
    continuation: &str,
    min_follow_h: f32,
) {
    builder.ensure_space(22.0 + min_follow_h, continuation);
    let y = builder.y;
    let content = builder.current_content();
    content.set_fill_rgb(0.05, 0.45, 0.56);
    content.rect(MARGIN_X, y - 2.0, 3.0, 12.0);
    content.fill_nonzero();
    content.set_fill_rgb(0.07, 0.11, 0.16);
    draw_text(content, FONT_BOLD, 11.0, MARGIN_X + 8.0, y, title);
    content.set_stroke_rgb(0.88, 0.91, 0.94);
    content.set_line_width(0.6);
    content.move_to(MARGIN_X, y - 6.0);
    content.line_to(A4_WIDTH - MARGIN_X, y - 6.0);
    content.stroke();
    builder.y -= 20.0;
}

fn draw_framed_image(
    builder: &mut ReportLayoutBuilder,
    encoded: &EncodedImage,
    xobj_name: &str,
    frame_x: f32,
    frame_top_y: f32,
    frame_w: f32,
    max_img_h: f32,
    caption: &str,
) -> f32 {
    let caption_h = 16.0;
    let pad = 4.0;
    let inner_w = (frame_w - pad * 2.0).max(20.0);
    let inner_h = max_img_h.max(40.0);

    // Compute exact aspect-preserving draw rect anchored to top of frame so short wide images don't waste vertical height
    let natural_scale =
        (inner_w / encoded.width.max(1) as f32).min(inner_h / encoded.height.max(1) as f32);
    let actual_img_h = (encoded.height.max(1) as f32 * natural_scale).min(inner_h);
    let box_h = actual_img_h + pad * 2.0 + caption_h;
    let frame_bottom_y = frame_top_y - box_h;

    let img_box_y = frame_bottom_y + caption_h + pad;
    let draw_rect = fit_image_rect(
        encoded.width,
        encoded.height,
        frame_x + pad,
        img_box_y,
        inner_w,
        actual_img_h,
    );

    builder.register_image(xobj_name.to_string(), encoded.xobj_ref);
    let content = builder.current_content();

    // Outer border & dark clinical mat behind radiograph
    content.set_fill_rgb(0.97, 0.98, 0.99);
    content.set_stroke_rgb(0.78, 0.83, 0.88);
    content.set_line_width(0.8);
    content.rect(frame_x, frame_bottom_y, frame_w, box_h);
    content.fill_nonzero_and_stroke();

    content.set_fill_rgb(0.04, 0.05, 0.08);
    content.rect(frame_x + pad, img_box_y, inner_w, actual_img_h);
    content.fill_nonzero();

    content.save_state();
    content.transform([
        draw_rect.width,
        0.0,
        0.0,
        draw_rect.height,
        draw_rect.x,
        draw_rect.y,
    ]);
    content.x_object(Name(xobj_name.as_bytes()));
    content.restore_state();

    // Caption bar
    content.set_fill_rgb(0.30, 0.38, 0.47);
    let dim_suffix = format!("{} ({}x{} px)", caption, encoded.width, encoded.height);
    draw_text(
        content,
        FONT_BOLD,
        7.5,
        frame_x + 6.0,
        frame_bottom_y + 5.0,
        &dim_suffix,
    );

    box_h
}

fn draw_findings_table_header(builder: &mut ReportLayoutBuilder) {
    let y = builder.y;
    let header_h = 18.0;
    let content = builder.current_content();
    content.set_fill_rgb(0.92, 0.95, 0.97);
    content.set_stroke_rgb(0.82, 0.86, 0.90);
    content.set_line_width(0.6);
    content.rect(MARGIN_X, y - header_h, CONTENT_WIDTH, header_h);
    content.fill_nonzero_and_stroke();

    content.set_fill_rgb(0.24, 0.32, 0.42);
    draw_text(content, FONT_BOLD, 7.5, MARGIN_X + 6.0, y - 12.0, "MARKER");
    draw_text(
        content,
        FONT_BOLD,
        7.5,
        MARGIN_X + 48.0,
        y - 12.0,
        "GIGI / REGIO",
    );
    draw_text(content, FONT_BOLD, 7.5, MARGIN_X + 150.0, y - 12.0, "SEV");
    draw_text(
        content,
        FONT_BOLD,
        7.5,
        MARGIN_X + 188.0,
        y - 12.0,
        "TEMUAN & URAIAN KLINIS",
    );
    builder.y -= header_h;
}

fn draw_measurements_table_header(builder: &mut ReportLayoutBuilder) {
    let y = builder.y;
    let header_h = 18.0;
    let content = builder.current_content();
    content.set_fill_rgb(0.92, 0.95, 0.97);
    content.set_stroke_rgb(0.82, 0.86, 0.90);
    content.set_line_width(0.6);
    content.rect(MARGIN_X, y - header_h, CONTENT_WIDTH, header_h);
    content.fill_nonzero_and_stroke();

    content.set_fill_rgb(0.24, 0.32, 0.42);
    draw_text(
        content,
        FONT_BOLD,
        7.5,
        MARGIN_X + 8.0,
        y - 12.0,
        "LABEL PENGUKURAN",
    );
    draw_text(content, FONT_BOLD, 7.5, MARGIN_X + 250.0, y - 12.0, "TIPE");
    draw_text(
        content,
        FONT_BOLD,
        7.5,
        MARGIN_X + 380.0,
        y - 12.0,
        "NILAI TERUKUR",
    );
    builder.y -= header_h;
}

fn severity_badge_colors(sev: &str) -> ((f32, f32, f32), (f32, f32, f32), (f32, f32, f32)) {
    match sev.to_ascii_uppercase().as_str() {
        "S3" => ((0.98, 0.91, 0.91), (0.85, 0.45, 0.46), (0.68, 0.14, 0.16)),
        "S2" => ((0.99, 0.95, 0.87), (0.88, 0.65, 0.25), (0.62, 0.36, 0.04)),
        _ => ((0.91, 0.96, 0.97), (0.55, 0.78, 0.84), (0.06, 0.40, 0.50)),
    }
}

pub fn build_analysis_report_pdf(input: &PdfReportInput) -> Result<Vec<u8>, ReportError> {
    // Reserve IDs: 1 = Catalog, 2 = Pages, 3 = Helvetica, 4 = Helvetica-Bold, 5.. = Image XObjects
    let catalog_id = Ref::new(1);
    let pages_id = Ref::new(2);
    let font_regular_id = Ref::new(3);
    let font_bold_id = Ref::new(4);
    let mut next_id = 5i32;

    let mut encoded_pairs: Vec<(EncodedImage, Option<EncodedImage>)> =
        Vec::with_capacity(input.items.len());

    for item in &input.items {
        let ann_ref = Ref::new(next_id);
        next_id += 1;
        let ann_img = encode_image_flate(&item.annotated_image_bytes, ann_ref)?;

        let clean_img = if let Some(clean_bytes) = item.clean_image_bytes.as_deref() {
            let clean_ref = Ref::new(next_id);
            next_id += 1;
            Some(encode_image_flate(clean_bytes, clean_ref)?)
        } else {
            None
        };
        encoded_pairs.push((ann_img, clean_img));
    }

    let mut builder = ReportLayoutBuilder::new("Ringkasan Kasus");

    // ─── Cover & Clinical Summary ────────────────────────────────────────
    {
        let y_start = builder.y;
        {
            let content = builder.current_content();
            content.set_fill_rgb(0.05, 0.45, 0.56);
            draw_text(
                content,
                FONT_BOLD,
                8.5,
                MARGIN_X,
                y_start,
                "LAPORAN ANALISIS RADIOGRAFI KLINIS",
            );

            let is_final = input.report_status.eq_ignore_ascii_case("FINAL");
            let pill_colors = if is_final {
                ((0.89, 0.97, 0.93), (0.28, 0.72, 0.54), (0.06, 0.42, 0.28))
            } else {
                ((0.94, 0.96, 0.98), (0.72, 0.78, 0.85), (0.28, 0.36, 0.46))
            };
            draw_pill(
                content,
                A4_WIDTH - MARGIN_X - 78.0,
                y_start - 5.0,
                78.0,
                16.0,
                pill_colors.0,
                pill_colors.1,
                pill_colors.2,
                &format!(
                    "{} v{}",
                    input.report_status.to_uppercase(),
                    input.report_version
                ),
                7.5,
            );
        }
        builder.y -= 22.0;

        // Title wrapped cleanly to full width
        let title_lines = wrap_text_to_width(&input.title, CONTENT_WIDTH, 17.0, true);
        for line in title_lines {
            let y = builder.y;
            let content = builder.current_content();
            content.set_fill_rgb(0.07, 0.11, 0.16);
            draw_text(content, FONT_BOLD, 17.0, MARGIN_X, y, &line);
            builder.y -= 21.0;
        }

        {
            let y = builder.y + 3.0;
            let content = builder.current_content();
            content.set_fill_rgb(0.36, 0.43, 0.52);
            let subtitle = format!(
                "Tanggal Laporan: {}   |   Total Citra: {}   |   Dokumen Immutable",
                input.generated_at,
                input.items.len()
            );
            draw_text(content, FONT_REGULAR, 8.8, MARGIN_X, y, &subtitle);
        }
        builder.y -= 18.0;

        // Patient / Clinician / Facility metadata card (2x2)
        let box_h = 84.0;
        let box_top = builder.y;
        {
            let content = builder.current_content();
            content.set_fill_rgb(0.95, 0.97, 0.98);
            content.set_stroke_rgb(0.82, 0.86, 0.90);
            content.set_line_width(0.8);
            content.rect(MARGIN_X, box_top - box_h, CONTENT_WIDTH, box_h);
            content.fill_nonzero_and_stroke();

            // Subtle interior dividers
            content.set_stroke_rgb(0.88, 0.91, 0.94);
            content.set_line_width(0.5);
            content.move_to(MARGIN_X + 12.0, box_top - box_h * 0.5);
            content.line_to(A4_WIDTH - MARGIN_X - 12.0, box_top - box_h * 0.5);
            content.stroke();

            let col2 = MARGIN_X + CONTENT_WIDTH * 0.5 + 10.0;
            let row1 = box_top - 16.0;
            let row2 = box_top - 56.0;

            content.set_fill_rgb(0.36, 0.43, 0.52);
            draw_text(content, FONT_BOLD, 7.2, MARGIN_X + 12.0, row1, "PASIEN");
            draw_text(content, FONT_BOLD, 7.2, col2, row1, "DOKTER / PEMERIKSA");
            draw_text(
                content,
                FONT_BOLD,
                7.2,
                MARGIN_X + 12.0,
                row2,
                "FASILITAS KLINIK",
            );
            draw_text(
                content,
                FONT_BOLD,
                7.2,
                col2,
                row2,
                "JUMLAH RADIOGRAFI & TEMUAN",
            );

            let total_findings: usize = input
                .items
                .iter()
                .map(|it| it.structured_findings.len())
                .sum();
            let col_w = CONTENT_WIDTH * 0.5 - 24.0;
            let patient_line = wrap_text_to_width(&input.patient_name, col_w, 10.0, true)
                .into_iter()
                .next()
                .unwrap_or_default();
            let creator_line = wrap_text_to_width(&input.creator_name, col_w, 10.0, true)
                .into_iter()
                .next()
                .unwrap_or_default();
            let facility_raw = input
                .facility_name
                .as_deref()
                .unwrap_or("X-Core Clinical Workspace");
            let facility_line = wrap_text_to_width(facility_raw, col_w, 9.5, false)
                .into_iter()
                .next()
                .unwrap_or_default();
            let count_line = format!(
                "{} citra radiografi, {} temuan bernomor",
                input.items.len(),
                total_findings
            );

            content.set_fill_rgb(0.07, 0.11, 0.16);
            draw_text(
                content,
                FONT_BOLD,
                10.0,
                MARGIN_X + 12.0,
                row1 - 14.0,
                &patient_line,
            );
            draw_text(content, FONT_BOLD, 10.0, col2, row1 - 14.0, &creator_line);
            draw_text(
                content,
                FONT_REGULAR,
                9.5,
                MARGIN_X + 12.0,
                row2 - 14.0,
                &facility_line,
            );
            draw_text(content, FONT_REGULAR, 9.5, col2, row2 - 14.0, &count_line);
        }
        builder.y -= box_h + 22.0;

        // Clinical Context
        draw_section_heading(
            &mut builder,
            "Konteks Klinis",
            "Ringkasan Kasus (lanjutan)",
            28.0,
        );
        let clinical_fields = [
            ("chief_complaint", "Keluhan Utama"),
            ("clinical_indication", "Indikasi Klinis"),
            ("clinical_notes", "Riwayat & Catatan Klinis"),
        ];
        let mut any_clinical = false;
        for (key, label) in clinical_fields {
            if let Some(val) = input.clinical_data.get(key).and_then(Value::as_str) {
                let trimmed = val.trim();
                if !trimmed.is_empty() {
                    any_clinical = true;
                    let wrapped = wrap_text_to_width(trimmed, CONTENT_WIDTH - 6.0, 9.2, false);
                    builder.ensure_space(14.0 + 13.0, "Ringkasan Kasus (lanjutan)");
                    {
                        let y = builder.y;
                        let content = builder.current_content();
                        content.set_fill_rgb(0.36, 0.43, 0.52);
                        draw_text(content, FONT_BOLD, 8.2, MARGIN_X, y, label);
                    }
                    builder.y -= 13.0;
                    for line in wrapped {
                        builder.ensure_space(14.0, "Ringkasan Kasus (lanjutan)");
                        let y = builder.y;
                        let content = builder.current_content();
                        content.set_fill_rgb(0.07, 0.11, 0.16);
                        draw_text(content, FONT_REGULAR, 9.2, MARGIN_X + 4.0, y, &line);
                        builder.y -= 13.0;
                    }
                    builder.y -= 6.0;
                }
            }
        }
        if !any_clinical {
            let y = builder.y;
            let content = builder.current_content();
            content.set_fill_rgb(0.36, 0.43, 0.52);
            draw_text(
                content,
                FONT_REGULAR,
                9.0,
                MARGIN_X,
                y,
                "Belum ada konteks klinis yang dicatat.",
            );
            builder.y -= 18.0;
        }

        // Radiograph index summary
        builder.y -= 6.0;
        draw_section_heading(
            &mut builder,
            "Daftar Radiografi",
            "Ringkasan Kasus (lanjutan)",
            24.0,
        );
        for (idx, item) in input.items.iter().enumerate() {
            let lbl = radiograph_label(&item.radiograph_type, &item.tooth_numbers, idx);
            let title_suffix = item
                .title
                .as_deref()
                .filter(|t| !t.trim().is_empty())
                .map(|t| format!(" - {t}"))
                .unwrap_or_default();
            let entry = format!(
                "{lbl}{title_suffix} ({} temuan, {} pengukuran)",
                item.structured_findings.len(),
                item.measurements.len()
            );
            let wrapped = wrap_text_to_width(&entry, CONTENT_WIDTH - 14.0, 9.0, false);
            let row_h = (wrapped.len() as f32 * 12.5) + 6.0;
            builder.ensure_space(row_h, "Ringkasan Kasus (lanjutan)");

            if idx % 2 == 1 {
                let y = builder.y;
                let content = builder.current_content();
                content.set_fill_rgb(0.96, 0.97, 0.98);
                content.rect(MARGIN_X, y - row_h + 6.0, CONTENT_WIDTH, row_h - 2.0);
                content.fill_nonzero();
            }

            for line in wrapped {
                let y = builder.y - 3.0;
                let content = builder.current_content();
                content.set_fill_rgb(0.07, 0.11, 0.16);
                draw_text(content, FONT_REGULAR, 9.0, MARGIN_X + 6.0, y, &line);
                builder.y -= 12.5;
            }
            builder.y -= 4.0;
        }

        // Clinical conclusion (full multi-page wrapping, never truncated)
        if let Some(conclusion) = input.conclusion.as_deref().filter(|c| !c.trim().is_empty()) {
            builder.y -= 10.0;
            draw_section_heading(
                &mut builder,
                "Kesimpulan Klinis",
                "Kesimpulan (lanjutan)",
                28.0,
            );
            let lines = wrap_text_to_width(conclusion.trim(), CONTENT_WIDTH - 16.0, 9.4, false);
            for line in lines {
                builder.ensure_space(14.0, "Kesimpulan (lanjutan)");
                let y = builder.y;
                let content = builder.current_content();
                content.set_fill_rgb(0.07, 0.11, 0.16);
                draw_text(content, FONT_REGULAR, 9.4, MARGIN_X + 4.0, y, &line);
                builder.y -= 13.5;
            }
        }
    }

    // ─── Per-Item Radiograph & Findings Pages ────────────────────────────
    for (idx, (item, (ann_img, clean_img_opt))) in
        input.items.iter().zip(encoded_pairs.iter()).enumerate()
    {
        let label = radiograph_label(&item.radiograph_type, &item.tooth_numbers, idx);
        let continuation_label = format!("{label} (lanjutan)");
        builder.start_page(&label);

        // Item Title + FDI badge row
        {
            let y = builder.y;
            let content = builder.current_content();
            content.set_fill_rgb(0.07, 0.11, 0.16);
            draw_text(content, FONT_BOLD, 13.5, MARGIN_X, y, &label);

            if !item.tooth_numbers.is_empty() {
                let fdi_label = format!("FDI {}", item.tooth_numbers.join(", "));
                let pill_w = (estimate_text_width(&fdi_label, 7.5, true) + 14.0).clamp(48.0, 150.0);
                draw_pill(
                    content,
                    A4_WIDTH - MARGIN_X - pill_w,
                    y - 3.0,
                    pill_w,
                    15.5,
                    (0.91, 0.96, 0.97),
                    (0.45, 0.72, 0.80),
                    (0.05, 0.40, 0.50),
                    &fdi_label,
                    7.5,
                );
            }
        }
        builder.y -= 16.0;

        if let Some(title) = item.title.as_deref().filter(|t| !t.trim().is_empty()) {
            let title_lines = wrap_text_to_width(title, CONTENT_WIDTH, 9.2, false);
            for line in title_lines {
                let y = builder.y;
                let content = builder.current_content();
                content.set_fill_rgb(0.36, 0.43, 0.52);
                draw_text(content, FONT_REGULAR, 9.2, MARGIN_X, y, &line);
                builder.y -= 12.5;
            }
            builder.y -= 3.0;
        }

        // Aspect-preserving framed CLEAN + ANNOTATED images
        let ann_name = format!("ImA{idx}");
        let aspect = ann_img.width.max(1) as f32 / ann_img.height.max(1) as f32;
        if let Some(clean_img) = clean_img_opt {
            let clean_name = format!("ImC{idx}");
            if aspect >= 1.85 {
                // Wide panoramic: stack ANNOTATED (primary) over CLEAN (reference) at full width
                let top_y_ann = builder.y;
                let h1 = draw_framed_image(
                    &mut builder,
                    ann_img,
                    &ann_name,
                    MARGIN_X,
                    top_y_ann,
                    CONTENT_WIDTH,
                    192.0,
                    "ANNOTATED - Marker & Anotasi",
                );
                builder.y -= h1 + 8.0;
                builder.ensure_space(160.0, &continuation_label);
                let top_y_clean = builder.y;
                let h2 = draw_framed_image(
                    &mut builder,
                    clean_img,
                    &clean_name,
                    MARGIN_X,
                    top_y_clean,
                    CONTENT_WIDTH,
                    156.0,
                    "CLEAN - Citra Asli",
                );
                builder.y -= h2 + 16.0;
            } else {
                // Portrait / square / CBCT slice: crisp side-by-side pair
                let gap = 10.0;
                let col_w = (CONTENT_WIDTH - gap) * 0.5;
                let top_y = builder.y;
                let h_left = draw_framed_image(
                    &mut builder,
                    clean_img,
                    &clean_name,
                    MARGIN_X,
                    top_y,
                    col_w,
                    245.0,
                    "CLEAN - Citra Asli",
                );
                let h_right = draw_framed_image(
                    &mut builder,
                    ann_img,
                    &ann_name,
                    MARGIN_X + col_w + gap,
                    top_y,
                    col_w,
                    245.0,
                    "ANNOTATED - Marker & Anotasi",
                );
                builder.y -= h_left.max(h_right) + 18.0;
            }
        } else {
            let top_y = builder.y;
            let h = draw_framed_image(
                &mut builder,
                ann_img,
                &ann_name,
                MARGIN_X,
                top_y,
                CONTENT_WIDTH,
                280.0,
                "ANNOTATED - Radiografi Beranotasi",
            );
            builder.y -= h + 18.0;
        }

        // Structured Findings Table with repeating column headers on page breaks
        draw_section_heading(&mut builder, "Temuan Klinis", &continuation_label, 42.0);
        if item.structured_findings.is_empty() {
            let fallback = item
                .findings
                .as_deref()
                .filter(|f| !f.trim().is_empty())
                .unwrap_or("Tidak ada temuan bernomor yang dicatat.");
            for line in wrap_text_to_width(fallback, CONTENT_WIDTH - 8.0, 9.0, false) {
                builder.ensure_space(14.0, &continuation_label);
                let y = builder.y;
                let content = builder.current_content();
                content.set_fill_rgb(0.36, 0.43, 0.52);
                draw_text(content, FONT_REGULAR, 9.0, MARGIN_X + 4.0, y, &line);
                builder.y -= 13.0;
            }
            builder.y -= 6.0;
        } else {
            draw_findings_table_header(&mut builder);

            let loc_col_w = 96.0;
            let desc_col_w = CONTENT_WIDTH - 194.0;

            for (row_idx, finding) in item.structured_findings.iter().enumerate() {
                let loc = if !finding.tooth_numbers.is_empty() {
                    format!("FDI {}", finding.tooth_numbers.join(", "))
                } else if let Some(region) = finding.region.as_deref().filter(|r| !r.is_empty()) {
                    region.to_string()
                } else {
                    "Regio umum".to_string()
                };
                let sev = item
                    .finding_severities
                    .get(&finding.annotation_id)
                    .map(|s| s.to_ascii_uppercase())
                    .filter(|s| matches!(s.as_str(), "S1" | "S2" | "S3"))
                    .unwrap_or_else(|| "S1".to_string());

                let title_opt = finding
                    .title
                    .as_deref()
                    .map(str::trim)
                    .filter(|t| !t.is_empty());
                let loc_lines = wrap_text_to_width(&loc, loc_col_w, 8.5, true);
                let title_lines = title_opt
                    .map(|t| wrap_text_to_width(t, desc_col_w, 8.8, true))
                    .unwrap_or_default();
                let desc_lines =
                    wrap_text_to_width(finding.description.trim(), desc_col_w, 8.5, false);

                let text_lines_count = title_lines.len() + desc_lines.len();
                let content_lines = text_lines_count.max(loc_lines.len()).max(1);
                let row_h = (content_lines as f32 * 11.8) + 12.0;

                if builder.ensure_space(row_h, &continuation_label) {
                    draw_findings_table_header(&mut builder);
                }

                let row_top = builder.y;
                let row_bottom = row_top - row_h;

                {
                    let content = builder.current_content();
                    if row_idx % 2 == 1 {
                        content.set_fill_rgb(0.97, 0.98, 0.99);
                        content.rect(MARGIN_X, row_bottom, CONTENT_WIDTH, row_h);
                        content.fill_nonzero();
                    }

                    // Bottom row rule
                    content.set_stroke_rgb(0.88, 0.91, 0.94);
                    content.set_line_width(0.5);
                    content.move_to(MARGIN_X, row_bottom);
                    content.line_to(A4_WIDTH - MARGIN_X, row_bottom);
                    content.stroke();

                    // Marker badge
                    draw_pill(
                        content,
                        MARGIN_X + 6.0,
                        row_top - 19.0,
                        28.0,
                        14.0,
                        (0.05, 0.45, 0.56),
                        (0.05, 0.45, 0.56),
                        (1.0, 1.0, 1.0),
                        &format!("#{}", finding.marker_number),
                        7.5,
                    );

                    // FDI / region column
                    content.set_fill_rgb(0.07, 0.11, 0.16);
                    let mut ly = row_top - 14.0;
                    for line in &loc_lines {
                        draw_text(content, FONT_BOLD, 8.5, MARGIN_X + 48.0, ly, line);
                        ly -= 11.8;
                    }

                    // Severity badge
                    let (bg, border, fg) = severity_badge_colors(&sev);
                    draw_pill(
                        content,
                        MARGIN_X + 150.0,
                        row_top - 19.0,
                        26.0,
                        14.0,
                        bg,
                        border,
                        fg,
                        &sev,
                        7.2,
                    );

                    // Finding title + wrapped description
                    let mut dy = row_top - 14.0;
                    for line in &title_lines {
                        content.set_fill_rgb(0.07, 0.11, 0.16);
                        draw_text(content, FONT_BOLD, 8.8, MARGIN_X + 188.0, dy, line);
                        dy -= 11.8;
                    }
                    for line in &desc_lines {
                        content.set_fill_rgb(0.20, 0.27, 0.35);
                        draw_text(content, FONT_REGULAR, 8.5, MARGIN_X + 188.0, dy, line);
                        dy -= 11.8;
                    }
                }

                builder.y = row_bottom;
            }
            builder.y -= 10.0;
        }

        // Measurements Table with repeating header & zero truncation
        if !item.measurements.is_empty() {
            draw_section_heading(&mut builder, "Pengukuran", &continuation_label, 38.0);
            draw_measurements_table_header(&mut builder);

            for (m_idx, m) in item.measurements.iter().enumerate() {
                let label_lines = wrap_text_to_width(&m.label, 232.0, 8.5, false);
                let type_lines = wrap_text_to_width(&m.measurement_type, 120.0, 8.5, false);
                let val_lines = wrap_text_to_width(&m.value, 124.0, 8.5, true);
                let line_cnt = label_lines
                    .len()
                    .max(type_lines.len())
                    .max(val_lines.len())
                    .max(1);
                let row_h = (line_cnt as f32 * 11.5) + 10.0;

                if builder.ensure_space(row_h, &continuation_label) {
                    draw_measurements_table_header(&mut builder);
                }

                let row_top = builder.y;
                let row_bottom = row_top - row_h;
                {
                    let content = builder.current_content();
                    if m_idx % 2 == 1 {
                        content.set_fill_rgb(0.97, 0.98, 0.99);
                        content.rect(MARGIN_X, row_bottom, CONTENT_WIDTH, row_h);
                        content.fill_nonzero();
                    }
                    content.set_stroke_rgb(0.88, 0.91, 0.94);
                    content.set_line_width(0.5);
                    content.move_to(MARGIN_X, row_bottom);
                    content.line_to(A4_WIDTH - MARGIN_X, row_bottom);
                    content.stroke();

                    content.set_fill_rgb(0.07, 0.11, 0.16);
                    let mut ly = row_top - 13.0;
                    for line in &label_lines {
                        draw_text(content, FONT_REGULAR, 8.5, MARGIN_X + 8.0, ly, line);
                        ly -= 11.5;
                    }
                    content.set_fill_rgb(0.36, 0.43, 0.52);
                    let mut ty = row_top - 13.0;
                    for line in &type_lines {
                        draw_text(content, FONT_REGULAR, 8.5, MARGIN_X + 250.0, ty, line);
                        ty -= 11.5;
                    }
                    content.set_fill_rgb(0.05, 0.45, 0.56);
                    let mut vy = row_top - 13.0;
                    for line in &val_lines {
                        draw_text(content, FONT_BOLD, 8.5, MARGIN_X + 380.0, vy, line);
                        vy -= 11.5;
                    }
                }
                builder.y = row_bottom;
            }
        }
    }

    // ─── Finalize PDF with Exact Page X of Y + Immutable Checksum ────────
    let total_pages = builder.pages.len();
    let mut page_ids = Vec::with_capacity(total_pages);
    let mut content_ids = Vec::with_capacity(total_pages);
    for _ in 0..total_pages {
        page_ids.push(Ref::new(next_id));
        next_id += 1;
        content_ids.push(Ref::new(next_id));
        next_id += 1;
    }

    let mut pdf = Pdf::new();
    pdf.catalog(catalog_id).pages(pages_id);
    pdf.pages(pages_id)
        .kids(page_ids.iter().copied())
        .count(total_pages as i32);

    pdf.type1_font(font_regular_id)
        .base_font(Name(b"Helvetica"));
    pdf.type1_font(font_bold_id)
        .base_font(Name(b"Helvetica-Bold"));

    // Emit image XObjects
    for (ann_img, clean_img_opt) in &encoded_pairs {
        let mut xobj = pdf.image_xobject(ann_img.xobj_ref, &ann_img.compressed_rgb);
        xobj.filter(Filter::FlateDecode);
        xobj.width(ann_img.width as i32);
        xobj.height(ann_img.height as i32);
        xobj.color_space().device_rgb();
        xobj.bits_per_component(8);
        xobj.finish();

        if let Some(clean_img) = clean_img_opt {
            let mut cxobj = pdf.image_xobject(clean_img.xobj_ref, &clean_img.compressed_rgb);
            cxobj.filter(Filter::FlateDecode);
            cxobj.width(clean_img.width as i32);
            cxobj.height(clean_img.height as i32);
            cxobj.color_space().device_rgb();
            cxobj.bits_per_component(8);
            cxobj.finish();
        }
    }

    // Emit every page with accurate header + Page X of Y + SHA-256 footer
    for (page_idx, mut buf) in builder.pages.into_iter().enumerate() {
        draw_header_and_footer(
            &mut buf.content,
            &buf.section,
            input.report_version,
            &input.report_status,
            &input.snapshot_checksum,
            page_idx + 1,
            total_pages,
        );

        let stream_bytes = buf.content.finish();
        pdf.stream(content_ids[page_idx], &stream_bytes);

        let mut page = pdf.page(page_ids[page_idx]);
        page.parent(pages_id);
        page.media_box(Rect::new(0.0, 0.0, A4_WIDTH, A4_HEIGHT));
        page.contents(content_ids[page_idx]);
        let mut resources = page.resources();
        {
            let mut fonts = resources.fonts();
            fonts.pair(FONT_REGULAR, font_regular_id);
            fonts.pair(FONT_BOLD, font_bold_id);
        }
        if !buf.images.is_empty() {
            let mut xobjects = resources.x_objects();
            for (img_name, img_ref) in &buf.images {
                xobjects.pair(Name(img_name.as_bytes()), *img_ref);
            }
        }
    }

    Ok(pdf.finish())
}
