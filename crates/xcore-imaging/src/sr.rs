use std::path::Path;

use dicom_dictionary_std::tags;
use dicom_object::InMemDicomObject;
use serde::{Deserialize, Serialize};

use crate::dicom::{open_dicom_robust, scan_study_directory};
use crate::error::ImagingError;
use crate::types::SeriesClassification;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SrFinding {
    pub label: String,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SrMeasurement {
    pub label: String,
    pub value: String,
    pub unit: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SrNode {
    pub value_type: String,
    pub concept: String,
    pub value: Option<String>,
    pub unit: Option<String>,
    pub children: Vec<SrNode>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SrReportFile {
    #[serde(rename = "seriesUid")]
    pub series_uid: String,
    pub description: String,
    pub file: String,
    pub content: Vec<SrNode>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StructuredReportResponse {
    #[serde(rename = "hasReport")]
    pub has_report: bool,
    pub findings: Vec<SrFinding>,
    pub measurements: Vec<SrMeasurement>,
    pub reports: Vec<SrReportFile>,
    pub manufacturer: Option<String>,
}

fn str_tag(obj: &InMemDicomObject, tag: dicom_core::Tag) -> Option<String> {
    obj.element(tag)
        .ok()
        .and_then(|el| el.to_str().ok())
        .map(|s| s.trim().trim_end_matches('\0').to_string())
        .filter(|s| !s.is_empty())
}

fn concept_meaning(obj: &InMemDicomObject, seq_tag: dicom_core::Tag) -> Option<String> {
    let seq = obj.element(seq_tag).ok()?.items()?;
    let first = seq.first()?;
    str_tag(first, tags::CODE_MEANING).or_else(|| str_tag(first, tags::CODE_VALUE))
}

fn parse_content_sequence(
    obj: &InMemDicomObject,
    findings: &mut Vec<SrFinding>,
    measurements: &mut Vec<SrMeasurement>,
) -> Vec<SrNode> {
    let Some(items) = obj
        .element(tags::CONTENT_SEQUENCE)
        .ok()
        .and_then(|el| el.items())
    else {
        return Vec::new();
    };

    let mut nodes = Vec::new();
    for item in items {
        let value_type = str_tag(item, tags::VALUE_TYPE).unwrap_or_else(|| "CONTAINER".to_string());
        let concept = concept_meaning(item, tags::CONCEPT_NAME_CODE_SEQUENCE)
            .unwrap_or_else(|| "Item".to_string());

        let mut value = None;
        let mut unit = None;

        match value_type.as_str() {
            "TEXT" => {
                if let Some(text) = str_tag(item, tags::TEXT_VALUE) {
                    findings.push(SrFinding {
                        label: concept.clone(),
                        text: text.clone(),
                    });
                    value = Some(text);
                }
            }
            "NUM" => {
                if let Some(mv_items) = item
                    .element(tags::MEASURED_VALUE_SEQUENCE)
                    .ok()
                    .and_then(|el| el.items())
                {
                    if let Some(mv) = mv_items.first() {
                        let numeric = str_tag(mv, tags::NUMERIC_VALUE);
                        let unit_str = concept_meaning(mv, tags::MEASUREMENT_UNITS_CODE_SEQUENCE);
                        if let Some(val_str) = numeric {
                            measurements.push(SrMeasurement {
                                label: concept.clone(),
                                value: val_str.clone(),
                                unit: unit_str.clone(),
                            });
                            value = Some(val_str);
                            unit = unit_str;
                        }
                    }
                }
            }
            "CODE" => {
                if let Some(code_val) = concept_meaning(item, tags::CONCEPT_CODE_SEQUENCE) {
                    findings.push(SrFinding {
                        label: concept.clone(),
                        text: code_val.clone(),
                    });
                    value = Some(code_val);
                }
            }
            _ => {}
        }

        let children = parse_content_sequence(item, findings, measurements);
        nodes.push(SrNode {
            value_type,
            concept,
            value,
            unit,
            children,
        });
    }

    nodes
}

pub fn extract_structured_reports(
    study_dir: &Path,
) -> Result<StructuredReportResponse, ImagingError> {
    let scanned = scan_study_directory(study_dir)?;
    let mut findings = Vec::new();
    let mut measurements = Vec::new();
    let mut reports = Vec::new();
    let mut manufacturer: Option<String> = None;

    for series in scanned
        .series
        .into_iter()
        .filter(|s| s.classification == SeriesClassification::Sr)
    {
        for inst in &series.instances {
            let Ok(obj) = open_dicom_robust(&inst.file_path) else {
                continue;
            };
            if manufacturer.is_none() {
                manufacturer = str_tag(&obj, tags::MANUFACTURER);
            }
            let content = parse_content_sequence(&obj, &mut findings, &mut measurements);
            let file_name = inst
                .file_path
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| "sr.dcm".to_string());

            reports.push(SrReportFile {
                series_uid: series.series_uid.clone(),
                description: series.series_description.clone(),
                file: file_name,
                content,
            });
        }
    }

    let has_report = !findings.is_empty() || !measurements.is_empty() || !reports.is_empty();
    Ok(StructuredReportResponse {
        has_report,
        findings,
        measurements,
        reports,
        manufacturer,
    })
}
