use std::collections::BTreeMap;
use std::io::Write;

use flate2::write::ZlibEncoder;
use flate2::Compression;
use pdf_writer::types::Predictor;
use pdf_writer::{Content, Filter, Finish, Name, Pdf, Rect, Ref, Str, TextStr};
use serde_json::Value;
use xcore_domain::models::StructuredFinding;

use crate::error::ReportError;
pub use crate::text::wrap_text_to_width;
use crate::text::{encode, width};

// The report is a letter as Indonesian offices write them: A4, Arial 11, 3 cm on the left,
// 2 cm on the right and at the top, 2.5 cm below (Permenkes 20/2024, chapter II I-M).
const CM: f32 = 28.3465;
pub const A4_WIDTH: f32 = 595.28;
pub const A4_HEIGHT: f32 = 841.89;
pub const MARGIN_X: f32 = 3.0 * CM;
pub const MARGIN_RIGHT: f32 = 2.0 * CM;
pub const CONTENT_WIDTH: f32 = A4_WIDTH - MARGIN_X - MARGIN_RIGHT;
const RIGHT: f32 = MARGIN_X + CONTENT_WIDTH;
const LETTERHEAD_TOP: f32 = A4_HEIGHT - (2.0 * CM);
const BODY_TOP: f32 = A4_HEIGHT - (2.6 * CM);
const BODY_BOTTOM: f32 = 2.5 * CM;

const BODY: f32 = 11.0;
const CELL: f32 = 10.0;
const NOTE: f32 = 9.0;
const LEAD: f32 = 1.3;
/// Room between a rule of a table and the text in it.
const PAD: f32 = 4.0;

const FONT_REGULAR: Name<'static> = Name(b"F1");
const FONT_BOLD: Name<'static> = Name(b"F2");
const GREY: f32 = 0.38;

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
    /// Measurements that no finding speaks of; the others are in the finding itself.
    pub measurements: Vec<PdfMeasurementRow>,
    pub annotated_image_bytes: Vec<u8>,
    pub clean_image_bytes: Option<Vec<u8>>,
    /// Only severities that somebody chose.
    pub finding_severities: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Default)]
pub struct PdfReportInput {
    pub title: String,
    pub report_number: String,
    pub report_version: i32,
    pub report_status: String,
    /// As it is to be read, in the time zone of the clinic.
    pub generated_at: String,
    pub snapshot_checksum: String,
    pub patient_name: String,
    pub patient_record_number: Option<String>,
    pub patient_birth: Option<String>,
    pub patient_sex: Option<String>,
    pub examined_at: Option<String>,
    pub creator_name: String,
    pub facility_name: Option<String>,
    pub facility_address: Option<String>,
    pub facility_phone: Option<String>,
    pub clinical_data: Value,
    pub conclusion: Option<String>,
    pub items: Vec<PdfReportItem>,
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
    let (iw, ih) = (img_w.max(1) as f32, img_h.max(1) as f32);
    let (bw, bh) = (box_w.max(1.0), box_h.max(1.0));
    let scale = (bw / iw).min(bh / ih);
    let (width, height) = ((iw * scale).min(bw), (ih * scale).min(bh));
    ImageDrawRect {
        x: box_x + (bw - width) * 0.5,
        y: box_y + (bh - height) * 0.5,
        width,
        height,
    }
}

struct EncodedImage {
    width: u32,
    height: u32,
    gray: bool,
    data: Vec<u8>,
    name: String,
    xobj_ref: Ref,
}

/// Lossless, like the picture that was saved. Neighbouring pixels of a radiograph differ
/// little, so their differences take a fraction of the space of the pixels themselves.
fn encode_image(bytes: &[u8], name: String, xobj_ref: Ref) -> Result<EncodedImage, ReportError> {
    let img = image::load_from_memory(bytes).map_err(|e| {
        ReportError::internal(
            "pdf_image_decode_failed",
            format!("Failed to decode render image for PDF: {e}"),
        )
    })?;
    let rgb = img.to_rgb8();
    let gray = rgb.pixels().all(|p| p[0] == p[1] && p[1] == p[2]);
    let (width, height) = rgb.dimensions();
    let (raw, channels) = if gray {
        (rgb.pixels().map(|p| p[0]).collect(), 1)
    } else {
        (rgb.into_raw(), 3)
    };
    let mut rows = Vec::with_capacity(raw.len() + height as usize);
    for row in raw.chunks_exact(width as usize * channels) {
        rows.push(1); // PNG filter "Sub"
        rows.extend(row.iter().enumerate().map(|(i, value)| {
            value.wrapping_sub(if i < channels { 0 } else { row[i - channels] })
        }));
    }
    let failed = |e| {
        ReportError::internal(
            "pdf_image_compress_failed",
            format!("Failed to compress PDF image: {e}"),
        )
    };
    let mut encoder = ZlibEncoder::new(Vec::new(), Compression::default());
    encoder.write_all(&rows).map_err(failed)?;
    let data = encoder.finish().map_err(failed)?;
    Ok(EncodedImage {
        width,
        height,
        gray,
        data,
        name,
        xobj_ref,
    })
}

struct Page {
    content: Content,
    images: Vec<(String, Ref)>,
}

/// Writes from top to bottom and turns the page when something no longer fits.
struct Paper {
    pages: Vec<Page>,
    y: f32,
}

#[derive(Clone, Copy, PartialEq)]
enum Side {
    Left,
    Middle,
}

impl Paper {
    fn new() -> Self {
        let mut paper = Self {
            pages: Vec::new(),
            y: LETTERHEAD_TOP,
        };
        paper.turn();
        paper.y = LETTERHEAD_TOP;
        paper
    }

    fn turn(&mut self) {
        self.pages.push(Page {
            content: Content::new(),
            images: Vec::new(),
        });
        self.y = BODY_TOP;
    }

    fn content(&mut self) -> &mut Content {
        &mut self.pages.last_mut().expect("at least one page").content
    }

    fn room(&self) -> f32 {
        self.y - BODY_BOTTOM
    }

    /// Turns the page unless `height` still fits on this one.
    fn need(&mut self, height: f32) -> bool {
        let turned = height > self.room() && self.y < BODY_TOP;
        if turned {
            self.turn();
        }
        turned
    }

    fn put(&mut self, text: &str, size: f32, bold: bool, x: f32, y: f32) {
        self.put_grey(text, size, bold, x, y, 0.0);
    }

    fn put_grey(&mut self, text: &str, size: f32, bold: bool, x: f32, y: f32, grey: f32) {
        let content = self.content();
        content.set_fill_gray(grey);
        write(content, text, size, bold, x, y);
    }

    /// One line below the last one, in the column `x` to `x + w`.
    fn line(&mut self, text: &str, size: f32, bold: bool, (x, w): (f32, f32), side: Side) {
        self.need(size * LEAD);
        self.y -= size * LEAD;
        let spare = w - width(text, size, bold);
        let at = match side {
            Side::Left => x,
            Side::Middle => x + (spare / 2.0),
        };
        let y = self.y + (size * (LEAD - 1.0));
        self.put(text, size, bold, at, y);
    }

    fn lines(&mut self, text: &str, size: f32, bold: bool, column: (f32, f32), side: Side) {
        for line in wrap_text_to_width(text, column.1, size, bold) {
            self.line(&line, size, bold, column, side);
        }
    }

    fn rule(&mut self, x: f32, w: f32, weight: f32, grey: f32) {
        let y = self.y;
        let content = self.content();
        content.set_stroke_gray(grey);
        content.set_line_width(weight);
        content.move_to(x, y);
        content.line_to(x + w, y);
        content.stroke();
    }

    /// A heading never stands alone at the foot of a page.
    fn heading(&mut self, text: &str, follows: f32) {
        self.y -= 11.0;
        self.need((BODY * LEAD) + follows);
        self.line(text, BODY, true, (MARGIN_X, CONTENT_WIDTH), Side::Left);
        self.y -= 2.0;
    }

    /// Label, colon and text that keeps to its own column.
    fn field(&mut self, label: &str, text: &str, size: f32, (x, w): (f32, f32), label_w: f32) {
        let start = x + label_w + 8.0;
        for (i, line) in wrap_text_to_width(text, w - label_w - 8.0, size, false)
            .iter()
            .enumerate()
        {
            self.line(line, size, false, (start, w), Side::Left);
            if i == 0 {
                let y = self.y + (size * (LEAD - 1.0));
                self.put(label, size, false, x, y);
                self.put(":", size, false, x + label_w, y);
            }
        }
    }

    fn picture(&mut self, image: &EncodedImage, at: ImageDrawRect) {
        let page = self.pages.last_mut().expect("at least one page");
        page.images.push((image.name.clone(), image.xobj_ref));
        let content = &mut page.content;
        content.save_state();
        content.transform([at.width, 0.0, 0.0, at.height, at.x, at.y]);
        content.x_object(Name(image.name.as_bytes()));
        content.restore_state();
    }
}

fn write(content: &mut Content, text: &str, size: f32, bold: bool, x: f32, y: f32) {
    content.begin_text();
    content.set_font(if bold { FONT_BOLD } else { FONT_REGULAR }, size);
    content.next_line(x, y);
    content.show(Str(&encode(text)));
    content.end_text();
}

/// A table with rules between its rows only. A row that is longer than a page goes on
/// overleaf, under the same column titles.
struct Table<'a> {
    columns: &'a [(&'a str, f32)],
}

type Cell = Vec<(String, bool)>;

impl Table<'_> {
    fn head(&self, paper: &mut Paper) {
        paper.rule(MARGIN_X, CONTENT_WIDTH, 0.8, 0.0);
        paper.y -= PAD;
        let y = paper.y - (CELL * LEAD) + (CELL * (LEAD - 1.0));
        let mut x = MARGIN_X;
        for (title, w) in self.columns {
            paper.put(title, CELL, true, x, y);
            x += w;
        }
        paper.y -= (CELL * LEAD) + PAD;
        paper.rule(MARGIN_X, CONTENT_WIDTH, 0.8, 0.0);
    }

    fn wrap(&self, column: usize, text: &str, bold: bool) -> Cell {
        self.wrap_over(column, 1, text, bold)
    }

    /// Text that may run on over the columns after its own, which are empty in that row.
    fn wrap_over(&self, column: usize, columns: usize, text: &str, bold: bool) -> Cell {
        let end = column + columns;
        let room: f32 = self.columns[column..end].iter().map(|(_, w)| w).sum();
        let gap = if end == self.columns.len() { 0.0 } else { 8.0 };
        wrap_text_to_width(text, room - gap, CELL, bold)
            .into_iter()
            .map(|line| (line, bold))
            .collect()
    }

    fn rows(&self, paper: &mut Paper, rows: &[Vec<Cell>]) {
        let lead = CELL * LEAD;
        paper.need(lead * 3.0 + PAD * 4.0);
        self.head(paper);
        for (index, row) in rows.iter().enumerate() {
            let tall = row.iter().map(Vec::len).max().unwrap_or(1).max(1);
            let mut from = 0;
            while from < tall {
                let whole = ((tall - from) as f32 * lead) + (PAD * 2.0);
                let fits_a_page = whole <= BODY_TOP - BODY_BOTTOM - (lead + PAD * 2.0);
                if whole > paper.room() && (fits_a_page || paper.room() < lead * 4.0) {
                    paper.turn();
                    self.head(paper);
                } else if index > 0 && from == 0 {
                    paper.rule(MARGIN_X, CONTENT_WIDTH, 0.4, 0.7);
                }
                let count = (((paper.room() - PAD * 2.0) / lead) as usize).clamp(1, tall - from);
                let top = paper.y - PAD;
                let mut x = MARGIN_X;
                for (cell, (_, w)) in row.iter().zip(self.columns) {
                    for (i, (text, bold)) in cell.iter().skip(from).take(count).enumerate() {
                        let y = top - (lead * (i + 1) as f32) + (CELL * (LEAD - 1.0));
                        paper.put(text, CELL, *bold, x, y);
                    }
                    x += w;
                }
                paper.y -= (count as f32 * lead) + (PAD * 2.0);
                from += count;
            }
        }
        paper.rule(MARGIN_X, CONTENT_WIDTH, 0.8, 0.0);
    }
}

fn filled(text: Option<&str>) -> Option<&str> {
    text.map(str::trim).filter(|t| !t.is_empty())
}

fn kind_of(radiograph_type: &str) -> &'static str {
    match radiograph_type {
        "PERIAPICAL" => "Radiografi periapikal",
        "PANORAMIC" => "Radiografi panoramik",
        "BITEWING" => "Radiografi bitewing",
        "OCCLUSAL" => "Radiografi oklusal",
        "CEPHALOMETRIC" => "Radiografi sefalometri",
        _ => "Radiografi",
    }
}

fn title_of(item: &PdfReportItem) -> String {
    let kind = kind_of(&item.radiograph_type);
    let mut title = match filled(item.title.as_deref()) {
        Some(title) if item.radiograph_type == "OTHER" => title.to_string(),
        Some(title) => format!("{kind}: {title}"),
        None => kind.to_string(),
    };
    let teeth: Vec<&str> = item
        .tooth_numbers
        .iter()
        .map(String::as_str)
        .filter(|tooth| !title.contains(tooth))
        .collect();
    if !teeth.is_empty() {
        title.push_str(&format!(" (gigi {})", teeth.join(", ")));
    }
    title
}

fn severity_of(item: &PdfReportItem, finding: &StructuredFinding) -> Option<&'static str> {
    match item
        .finding_severities
        .get(&finding.annotation_id)?
        .as_str()
    {
        "S1" => Some("Tingkat keparahan: ringan (S1)"),
        "S2" => Some("Tingkat keparahan: sedang (S2)"),
        "S3" => Some("Tingkat keparahan: berat (S3)"),
        _ => None,
    }
}

fn letterhead(paper: &mut Paper, input: &PdfReportInput) {
    let column = (MARGIN_X, CONTENT_WIDTH);
    let name = filled(input.facility_name.as_deref()).unwrap_or(&input.creator_name);
    paper.lines(&name.to_uppercase(), 14.0, true, column, Side::Middle);
    let contact: Vec<String> = [
        filled(input.facility_address.as_deref()).map(ToString::to_string),
        filled(input.facility_phone.as_deref()).map(|phone| format!("Telepon {phone}")),
    ]
    .into_iter()
    .flatten()
    .collect();
    if !contact.is_empty() {
        paper.lines(&contact.join(", "), CELL, false, column, Side::Middle);
    }
    paper.y -= 5.0;
    paper.rule(MARGIN_X, CONTENT_WIDTH, 1.6, 0.0);
    paper.y -= 2.4;
    paper.rule(MARGIN_X, CONTENT_WIDTH, 0.5, 0.0);
}

fn document_title(input: &PdfReportInput) -> String {
    let draft = if is_final(input) { "" } else { " (DRAF)" };
    format!("LAPORAN ANALISIS RADIOGRAFI KLINIS{draft}")
}

/// The day alone; the hour stands in the foot of every page.
fn date_of(input: &PdfReportInput) -> &str {
    input
        .generated_at
        .split(',')
        .next()
        .unwrap_or(&input.generated_at)
}

fn is_final(input: &PdfReportInput) -> bool {
    input.report_status.eq_ignore_ascii_case("FINAL")
}

/// Who, when and by whom, in two columns.
fn identity(paper: &mut Paper, input: &PdfReportInput) {
    let known = |text: &Option<String>| filled(text.as_deref()).unwrap_or("-").to_string();
    let left = [
        ("Nama pasien", input.patient_name.clone()),
        ("No. rekam medis", known(&input.patient_record_number)),
        ("Tanggal lahir", known(&input.patient_birth)),
        ("Jenis kelamin", known(&input.patient_sex)),
    ];
    let right = [
        ("Pemeriksa", input.creator_name.clone()),
        ("Tanggal citra", known(&input.examined_at)),
        ("Tanggal laporan", date_of(input).to_string()),
        ("Jumlah gambar", input.items.len().to_string()),
    ];
    let gap = 18.0;
    let half = (CONTENT_WIDTH - gap) / 2.0;
    let top = paper.y;
    let mut lowest = top;
    for (fields, x) in [(left, MARGIN_X), (right, MARGIN_X + half + gap)] {
        paper.y = top;
        for (label, text) in fields {
            paper.field(label, &text, CELL, (x, half), 82.0);
            paper.y -= 1.5;
        }
        lowest = lowest.min(paper.y);
    }
    paper.y = lowest;
}

/// A result is a value, not a sentence.
fn is_result(text: &str) -> bool {
    text.chars().count() <= 20
        && text.starts_with(|c: char| c.is_ascii_digit() || "≈±-".contains(c))
}

fn findings_table(paper: &mut Paper, input: &PdfReportInput) {
    let table = Table {
        columns: &[
            ("No.", 28.0),
            ("Gigi/regio", 68.0),
            ("Temuan", CONTENT_WIDTH - 28.0 - 68.0 - 92.0 - 42.0),
            ("Hasil", 92.0),
            ("Gambar", 42.0),
        ],
    };
    let mut rows = Vec::new();
    for (index, item) in input.items.iter().enumerate() {
        let figure = (index + 1).to_string();
        let teeth = item.tooth_numbers.join(", ");
        if let Some(text) = filled(item.findings.as_deref()) {
            let place = if teeth.is_empty() { "Umum" } else { &teeth };
            rows.push(vec![
                table.wrap(0, "-", false),
                table.wrap(1, place, false),
                table.wrap_over(2, 2, text, false),
                Vec::new(),
                table.wrap(4, &figure, false),
            ]);
        }
        for finding in &item.structured_findings {
            let place = if finding.tooth_numbers.is_empty() {
                filled(finding.region.as_deref())
                    .unwrap_or("Umum")
                    .to_string()
            } else {
                finding.tooth_numbers.join(", ")
            };
            let description = finding.description.trim();
            let title = filled(finding.title.as_deref());
            let (mut text, mut result) = (Vec::new(), Vec::new());
            match title {
                Some(title) if is_result(description) => {
                    text.extend(table.wrap(2, title, false));
                    result.extend(table.wrap(3, description, true));
                }
                Some(title) => {
                    text.extend(table.wrap_over(2, 2, title, true));
                    text.extend(table.wrap_over(2, 2, description, false));
                }
                None => text.extend(table.wrap_over(2, 2, description, false)),
            }
            if let Some(severity) = severity_of(item, finding) {
                text.extend(table.wrap(2, severity, false));
            }
            rows.push(vec![
                table.wrap(0, &finding.marker_number.to_string(), false),
                table.wrap(1, &place, false),
                text,
                result,
                table.wrap(4, &figure, false),
            ]);
        }
    }
    if rows.is_empty() {
        paper.lines(
            "Tidak ada temuan yang dicatat.",
            BODY,
            false,
            (MARGIN_X, CONTENT_WIDTH),
            Side::Left,
        );
    } else {
        table.rows(paper, &rows);
    }
}

/// The start of a text in one line, up to the end of a sentence if there is one.
fn brief(text: &str, room: f32) -> String {
    let sentence = text.split(". ").next().unwrap_or(text);
    let lines = wrap_text_to_width(sentence, room - 8.0, NOTE, false);
    if lines.len() > 1 {
        format!("{}...", lines[0].trim_end_matches([',', '.', ' ']))
    } else {
        lines[0].clone()
    }
}

fn measurements_table(paper: &mut Paper, input: &PdfReportInput) {
    let table = Table {
        columns: &[
            ("Pengukuran", CONTENT_WIDTH - 120.0 - 46.0),
            ("Hasil", 120.0),
            ("Gambar", 46.0),
        ],
    };
    let rows: Vec<Vec<Cell>> = input
        .items
        .iter()
        .enumerate()
        .flat_map(|(index, item)| item.measurements.iter().map(move |m| (index, m)))
        .map(|(index, m)| {
            vec![
                table.wrap(0, &m.label, false),
                table.wrap(1, &m.value, false),
                table.wrap(2, &(index + 1).to_string(), false),
            ]
        })
        .collect();
    if !rows.is_empty() {
        paper.heading("Pengukuran", 60.0);
        table.rows(paper, &rows);
    }
}

/// What was measured at two examinations of the patient, from the older to the newer one.
/// Left out when there is nothing to set side by side.
fn comparison_table(paper: &mut Paper, input: &PdfReportInput) {
    const DATE: f32 = 84.0;
    let Some(comparison) = input.clinical_data.get("comparison") else {
        return;
    };
    let said = |value: &Value, key: &str| -> Option<String> {
        filled(value.get(key).and_then(Value::as_str)).map(ToString::to_string)
    };
    let found = comparison
        .get("rows")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or_default();
    let (Some(older), Some(newer)) = (said(comparison, "older"), said(comparison, "newer")) else {
        return;
    };
    // A label that is more than a date stands under the table instead of over a column.
    let short = [&older, &newer]
        .iter()
        .all(|label| width(label, CELL, true) <= DATE - 6.0);
    let (first, second) = if short {
        (older.as_str(), newer.as_str())
    } else {
        ("Pertama", "Kedua")
    };
    let table = Table {
        columns: &[
            ("No.", 28.0),
            ("Temuan", CONTENT_WIDTH - 28.0 - DATE - DATE - 74.0 - 42.0),
            (first, DATE),
            (second, DATE),
            ("Perubahan", 74.0),
            ("Gambar", 42.0),
        ],
    };
    let number = |row: &Value, key: &str| {
        row.get(key)
            .and_then(Value::as_i64)
            .map_or_else(|| "-".to_string(), |n| n.to_string())
    };
    let rows: Vec<Vec<Cell>> = found
        .iter()
        .filter_map(|row| {
            let name = said(row, "name")?;
            let teeth: Vec<&str> = row
                .get("teeth")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .filter(|tooth| !name.contains(tooth))
                .collect();
            let name = if teeth.is_empty() {
                name
            } else {
                format!("{name} (gigi {})", teeth.join(", "))
            };
            let change = said(row, "change").unwrap_or_else(|| "-".to_string());
            let changed = change.starts_with(['+', '-', '−']) && change.chars().count() > 1;
            let cell = |key: &str| said(row, key).unwrap_or_else(|| "-".to_string());
            Some(vec![
                table.wrap(0, &number(row, "number"), false),
                table.wrap(1, &name, false),
                table.wrap(2, &cell("older"), false),
                table.wrap(3, &cell("newer"), false),
                table.wrap(4, &change, changed),
                table.wrap(5, &number(row, "figure"), false),
            ])
        })
        .collect();
    if rows.is_empty() {
        return;
    }
    paper.heading("Perbandingan Antarpemeriksaan", 60.0);
    paper.y -= 2.0;
    table.rows(paper, &rows);
    paper.y -= 5.0;
    let column = (MARGIN_X, CONTENT_WIDTH);
    if !short {
        let which = format!("Pertama: {older}. Kedua: {newer}.");
        paper.lines(&which, NOTE, false, column, Side::Left);
    }
    if let Some(note) = said(comparison, "note") {
        paper.lines(&note, NOTE, false, column, Side::Left);
    }
}

/// What the marks of a figure measured at the older examination, which is in the same
/// figure under the same number.
fn earlier_values(input: &PdfReportInput, figure: usize) -> BTreeMap<i64, String> {
    let whole = |row: &Value, key: &str| row.get(key).and_then(Value::as_i64);
    input
        .clinical_data
        .pointer("/comparison/rows")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|row| whole(row, "figure") == i64::try_from(figure).ok())
        .filter_map(|row| {
            let older = filled(row.get("older").and_then(Value::as_str))?;
            Some((whole(row, "number")?, older.to_string()))
        })
        .collect()
}

/// Numbered paragraphs keep their number in the margin of the text.
fn paragraphs(paper: &mut Paper, text: &str) {
    for paragraph in text.lines().map(str::trim).filter(|p| !p.is_empty()) {
        let (mark, rest) = match paragraph.split_once(' ') {
            Some((mark, rest))
                if mark.len() <= 3 && mark.ends_with(['.', ')']) && mark.len() > 1 =>
            {
                (mark, rest.trim())
            }
            _ => ("", paragraph),
        };
        let indent = if mark.is_empty() { 0.0 } else { 18.0 };
        for (i, line) in wrap_text_to_width(rest, CONTENT_WIDTH - indent, BODY, false)
            .iter()
            .enumerate()
        {
            paper.line(
                line,
                BODY,
                false,
                (MARGIN_X + indent, CONTENT_WIDTH),
                Side::Left,
            );
            if i == 0 && !mark.is_empty() {
                let y = paper.y + (BODY * (LEAD - 1.0));
                paper.put(mark, BODY, false, MARGIN_X, y);
            }
        }
        paper.y -= 3.0;
    }
}

/// A signature needs something above it that is signed, so the last section of the letter
/// moves with it to a new page when both do not fit on this one.
fn closing(paper: &mut Paper, title: &str, text: &str) {
    let lines: usize = text
        .lines()
        .filter(|p| !p.trim().is_empty())
        .map(|p| wrap_text_to_width(p, CONTENT_WIDTH - 18.0, BODY, false).len())
        .sum();
    let height = 30.0 + (lines as f32 * ((BODY * LEAD) + 3.0)) + 16.0 + SIGNATURE;
    if height > paper.room() && height < BODY_TOP - BODY_BOTTOM {
        paper.turn();
    }
    paper.heading(title, 30.0);
    paragraphs(paper, text);
}

const SIGNATURE: f32 = 116.0;

fn signature(paper: &mut Paper, input: &PdfReportInput) {
    let column = (MARGIN_X + (CONTENT_WIDTH * 0.54), CONTENT_WIDTH * 0.46);
    paper.y -= 16.0;
    paper.need(SIGNATURE);
    paper.line(
        &format!("........................, {}", date_of(input)),
        BODY,
        false,
        column,
        Side::Left,
    );
    paper.line("Pemeriksa,", BODY, false, column, Side::Left);
    if is_final(input) {
        paper.y -= 54.0;
    } else {
        paper.y -= 30.0;
        let y = paper.y;
        paper.put_grey("Draf, belum ditandatangani", NOTE, false, column.0, y, GREY);
        paper.y -= 24.0;
    }
    paper.lines(&input.creator_name, BODY, true, column, Side::Left);
    paper.line(
        "SIP ........................................",
        BODY,
        false,
        column,
        Side::Left,
    );
}

/// The figure as large as the page allows, with its numbers explained right under it.
fn figure(
    paper: &mut Paper,
    index: usize,
    item: &PdfReportItem,
    annotated: &EncodedImage,
    clean: Option<&EncodedImage>,
    earlier: &BTreeMap<i64, String>,
) {
    let tall_for = |image: &EncodedImage, w: f32, most: f32| {
        (w * image.height.max(1) as f32 / image.width.max(1) as f32).min(most)
    };
    let caption = wrap_text_to_width(
        &format!("Gambar {}. {}", index + 1, title_of(item)),
        CONTENT_WIDTH,
        CELL,
        true,
    );
    let mut legend: Vec<(String, String)> = Vec::new();
    for finding in &item.structured_findings {
        let description = finding.description.trim();
        let both = earlier
            .get(&i64::from(finding.marker_number))
            .map(|older| format!("{older}, lalu {description}"));
        let description = both.as_deref().unwrap_or(description);
        let text = match filled(finding.title.as_deref()) {
            Some(title) if description.chars().count() <= 48 => format!("{title}: {description}"),
            Some(title) => title.to_string(),
            None => description.to_string(),
        };
        legend.push((
            finding.marker_number.to_string(),
            brief(&text, CONTENT_WIDTH - 20.0),
        ));
    }
    // What is said about the picture as a whole, unless it needs a page of its own.
    let about = filled(item.findings.as_deref())
        .map(|text| wrap_text_to_width(text, CONTENT_WIDTH, NOTE, false))
        .filter(|lines| lines.len() <= 5)
        .unwrap_or_default();
    let small = about.len() + legend.len().min(12);
    let words = ((caption.len() as f32 * CELL) + (small as f32 * NOTE)) * LEAD + 16.0;
    let page = BODY_TOP - BODY_BOTTOM - 60.0; // the first one stands under the heading
    let most = (page - words).clamp(220.0, 440.0);

    let wide = annotated.width as f32 >= annotated.height as f32 * 1.6;
    let gap = 8.0;
    let half = (CONTENT_WIDTH - gap) / 2.0;
    let height = match clean {
        Some(clean) if wide => {
            tall_for(annotated, CONTENT_WIDTH, most / 2.0)
                + gap
                + tall_for(clean, CONTENT_WIDTH, most / 2.0)
        }
        Some(clean) => tall_for(annotated, half, most).max(tall_for(clean, half, most)),
        None => tall_for(annotated, CONTENT_WIDTH, most),
    };
    paper.y -= 14.0;
    paper.need(height + words);
    let place = |image: &EncodedImage, x: f32, top: f32, w: f32, h: f32| {
        fit_image_rect(image.width, image.height, x, top - h, w, h)
    };
    let top = paper.y;
    match clean {
        Some(clean) if wide => {
            let first = tall_for(annotated, CONTENT_WIDTH, most / 2.0);
            let second = height - gap - first;
            paper.picture(
                annotated,
                place(annotated, MARGIN_X, top, CONTENT_WIDTH, first),
            );
            let below = top - first - gap;
            paper.picture(clean, place(clean, MARGIN_X, below, CONTENT_WIDTH, second));
        }
        Some(clean) => {
            paper.picture(annotated, place(annotated, MARGIN_X, top, half, height));
            paper.picture(
                clean,
                place(clean, MARGIN_X + half + gap, top, half, height),
            );
        }
        None => paper.picture(
            annotated,
            place(annotated, MARGIN_X, top, CONTENT_WIDTH, height),
        ),
    }
    paper.y -= height + 5.0;
    for line in caption {
        paper.line(&line, CELL, true, (MARGIN_X, CONTENT_WIDTH), Side::Left);
    }
    if clean.is_some() {
        let sides = if wide {
            "Atas: dengan penanda. Bawah: citra asli."
        } else {
            "Kiri: dengan penanda. Kanan: citra asli."
        };
        paper.line(sides, NOTE, false, (MARGIN_X, CONTENT_WIDTH), Side::Left);
    }
    for line in about {
        paper.line(&line, NOTE, false, (MARGIN_X, CONTENT_WIDTH), Side::Left);
    }
    for (number, text) in legend {
        paper.line(
            &text,
            NOTE,
            false,
            (MARGIN_X + 20.0, CONTENT_WIDTH),
            Side::Left,
        );
        let y = paper.y + (NOTE * (LEAD - 1.0));
        paper.put(&number, NOTE, true, MARGIN_X, y);
    }
}

fn running_lines(content: &mut Content, input: &PdfReportInput, page: usize, pages: usize) {
    content.set_fill_gray(GREY);
    let y = A4_HEIGHT - (1.6 * CM);
    if page > 1 {
        let record = filled(input.patient_record_number.as_deref())
            .map(|number| format!(", No. RM {number}"))
            .unwrap_or_default();
        let whose = format!("{}{record}", input.patient_name);
        let title = document_title(input);
        let room = CONTENT_WIDTH - width(&title, NOTE, false) - 16.0;
        let whose = &wrap_text_to_width(&whose, room, NOTE, false)[0];
        write(content, whose, NOTE, false, MARGIN_X, y);
        let x = RIGHT - width(&title, NOTE, false);
        write(content, &title, NOTE, false, x, y);
    }
    let foot = 1.4 * CM;
    let short_hash = &input.snapshot_checksum[..input.snapshot_checksum.len().min(16)];
    let version = format!(
        "Versi {}, dibuat {}. SHA-256 {short_hash}",
        input.report_version, input.generated_at
    );
    write(content, &version, 8.0, false, MARGIN_X, foot);
    let count = format!("Halaman {page} dari {pages}");
    let x = RIGHT - width(&count, NOTE, false);
    write(content, &count, NOTE, false, x, foot);
}

pub fn build_analysis_report_pdf(input: &PdfReportInput) -> Result<Vec<u8>, ReportError> {
    let (catalog_id, pages_id, regular_id, bold_id, info_id) = (
        Ref::new(1),
        Ref::new(2),
        Ref::new(3),
        Ref::new(4),
        Ref::new(5),
    );
    let mut next_id = 6i32;
    let mut take = || {
        next_id += 1;
        Ref::new(next_id - 1)
    };

    let mut pictures: Vec<(EncodedImage, Option<EncodedImage>)> = Vec::new();
    for (i, item) in input.items.iter().enumerate() {
        let annotated = encode_image(&item.annotated_image_bytes, format!("ImA{i}"), take())?;
        let clean = match item.clean_image_bytes.as_deref() {
            Some(bytes) => Some(encode_image(bytes, format!("ImC{i}"), take())?),
            None => None,
        };
        pictures.push((annotated, clean));
    }

    let full = (MARGIN_X, CONTENT_WIDTH);
    let mut paper = Paper::new();
    letterhead(&mut paper, input);
    paper.y -= 16.0;
    paper.line(&document_title(input), 12.0, true, full, Side::Middle);
    paper.line(
        &format!("Nomor: {}", input.report_number),
        BODY,
        false,
        full,
        Side::Middle,
    );
    paper.y -= 10.0;
    identity(&mut paper, input);

    let clinical = |key: &str| filled(input.clinical_data.get(key).and_then(Value::as_str));
    paper.heading("Konteks Klinis", 30.0);
    let fields = [
        ("Keluhan utama", clinical("chief_complaint")),
        ("Indikasi", clinical("clinical_indication")),
        ("Riwayat/catatan", clinical("clinical_notes")),
        ("Teknik", clinical("technique")),
    ];
    for (label, text) in fields {
        // What was not asked is said, not left out.
        let missing = label != "Teknik";
        if let Some(text) = text.or(missing.then_some("tidak dicatat")) {
            paper.field(label, text, BODY, full, 90.0);
            paper.y -= 2.0;
        }
    }

    paper.heading("Temuan Klinis", 60.0);
    paper.y -= 2.0;
    if let Some(general) = clinical("general_findings") {
        paragraphs(&mut paper, general);
        paper.y -= 4.0;
    }
    findings_table(&mut paper, input);
    measurements_table(&mut paper, input);
    comparison_table(&mut paper, input);

    if let Some(open) = input
        .clinical_data
        .get("open_points")
        .and_then(Value::as_array)
    {
        let open: Vec<&str> = open.iter().filter_map(|p| filled(p.as_str())).collect();
        if !open.is_empty() {
            paper.heading("Perlu Diperiksa", 20.0);
            for (i, point) in open.iter().enumerate() {
                paragraphs(&mut paper, &format!("{}. {point}", i + 1));
            }
        }
    }

    let conclusion = filled(input.conclusion.as_deref()).unwrap_or("Belum diisi.");
    if let Some(advice) = clinical("recommendation") {
        paper.heading("Kesimpulan Klinis", 30.0);
        paragraphs(&mut paper, conclusion);
        closing(&mut paper, "Saran", advice);
    } else {
        closing(&mut paper, "Kesimpulan Klinis", conclusion);
    }
    signature(&mut paper, input);

    if !pictures.is_empty() {
        paper.turn();
        let column = (RIGHT - 190.0, 190.0);
        for (label, text) in [
            ("Lampiran", "Gambar"),
            ("Nomor", input.report_number.as_str()),
            ("Tanggal", date_of(input)),
        ] {
            paper.field(label, text, CELL, column, 48.0);
        }
    }
    for (i, (item, (annotated, clean))) in input.items.iter().zip(&pictures).enumerate() {
        let earlier = earlier_values(input, i + 1);
        figure(&mut paper, i, item, annotated, clean.as_ref(), &earlier);
    }

    let total = paper.pages.len();
    let ids: Vec<(Ref, Ref)> = (0..total).map(|_| (take(), take())).collect();
    let mut pdf = Pdf::new();
    pdf.catalog(catalog_id)
        .pages(pages_id)
        .lang(TextStr("id-ID"));
    pdf.document_info(info_id)
        .title(TextStr(&input.title))
        .producer(TextStr("X-Core"));
    pdf.pages(pages_id)
        .kids(ids.iter().map(|(page, _)| *page))
        .count(total as i32);
    for (id, name) in [(regular_id, "Helvetica"), (bold_id, "Helvetica-Bold")] {
        pdf.type1_font(id)
            .base_font(Name(name.as_bytes()))
            .encoding_predefined(Name(b"WinAnsiEncoding"));
    }
    for image in pictures
        .iter()
        .flat_map(|(annotated, clean)| std::iter::once(annotated).chain(clean))
    {
        let mut xobj = pdf.image_xobject(image.xobj_ref, &image.data);
        xobj.filter(Filter::FlateDecode);
        xobj.width(image.width as i32);
        xobj.height(image.height as i32);
        if image.gray {
            xobj.color_space().device_gray();
        } else {
            xobj.color_space().device_rgb();
        }
        xobj.bits_per_component(8);
        xobj.decode_parms()
            .predictor(Predictor::PngSub)
            .colors(if image.gray { 1 } else { 3 })
            .columns(image.width as i32);
        xobj.finish();
    }
    for (i, (mut page, (page_id, content_id))) in paper.pages.into_iter().zip(ids).enumerate() {
        running_lines(&mut page.content, input, i + 1, total);
        pdf.stream(content_id, &page.content.finish());
        let mut sheet = pdf.page(page_id);
        sheet
            .parent(pages_id)
            .media_box(Rect::new(0.0, 0.0, A4_WIDTH, A4_HEIGHT))
            .contents(content_id);
        let mut resources = sheet.resources();
        resources
            .fonts()
            .pair(FONT_REGULAR, regular_id)
            .pair(FONT_BOLD, bold_id);
        if !page.images.is_empty() {
            let mut xobjects = resources.x_objects();
            for (name, id) in &page.images {
                xobjects.pair(Name(name.as_bytes()), *id);
            }
        }
    }
    Ok(pdf.finish())
}
