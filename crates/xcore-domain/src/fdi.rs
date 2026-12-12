use std::collections::HashSet;

use crate::models::RadiographType;

pub const VALID_FDI_PERMANENT_TEETH: &[&str] = &[
    "11", "12", "13", "14", "15", "16", "17", "18",
    "21", "22", "23", "24", "25", "26", "27", "28",
    "31", "32", "33", "34", "35", "36", "37", "38",
    "41", "42", "43", "44", "45", "46", "47", "48",
];

pub fn is_valid_fdi_tooth(code: &str) -> bool {
    VALID_FDI_PERMANENT_TEETH.contains(&code)
}

pub fn normalize_tooth_numbers(values: &[String]) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut normalized = Vec::new();
    for raw in values {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        if seen.insert(trimmed.to_string()) {
            normalized.push(trimmed.to_string());
        }
    }
    normalized
}

pub fn validate_tooth_numbers(
    radiograph_type: RadiographType,
    values: &[String],
) -> Result<Vec<String>, Vec<String>> {
    let normalized = normalize_tooth_numbers(values);
    let mut errors = Vec::new();

    if radiograph_type == RadiographType::Periapical && normalized.is_empty() {
        errors.push("PERIAPICAL requires at least one tooth number".to_string());
    }
    if normalized.iter().any(|tooth| !is_valid_fdi_tooth(tooth)) {
        errors.push("tooth_numbers contains an invalid FDI permanent tooth number".to_string());
    }

    if errors.is_empty() {
        Ok(normalized)
    } else {
        Err(errors)
    }
}
