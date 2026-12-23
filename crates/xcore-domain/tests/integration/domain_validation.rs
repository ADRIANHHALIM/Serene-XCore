use std::collections::HashSet;

use serde_json::json;
use uuid::Uuid;
use xcore_domain::analysis_case::{
    normalize_structured_findings, validate_case_items, validate_finding_annotation_links,
    CaseItemInput, StructuredFindingInput, MAX_CASE_ITEMS,
};
use xcore_domain::annotation::{
    has_required_review_metadata, validate_annotation_payload, AnnotationPayloadInput,
};
use xcore_domain::fdi::{is_valid_fdi_tooth, normalize_tooth_numbers, validate_tooth_numbers};
use xcore_domain::models::{
    ClinicRole, RadiographType, RenderKind, ReportPreflightStatus, SourceInstanceKey, SourceKind,
    ViewerType,
};

#[test]
fn serde_contracts_match_legacy_frontend_values() {
    assert_eq!(serde_json::to_string(&ViewerType::TwoD).unwrap(), "\"2d\"");
    assert_eq!(
        serde_json::to_string(&ViewerType::Slice).unwrap(),
        "\"slice\""
    );
    assert_eq!(
        serde_json::to_string(&ViewerType::ThreeD).unwrap(),
        "\"3d\""
    );
    assert_eq!(
        serde_json::to_string(&RadiographType::Periapical).unwrap(),
        "\"PERIAPICAL\""
    );
    assert_eq!(
        serde_json::to_string(&SourceKind::StaticPng).unwrap(),
        "\"STATIC_PNG\""
    );
    assert_eq!(
        serde_json::to_string(&RenderKind::Annotated).unwrap(),
        "\"ANNOTATED\""
    );
    assert_eq!(
        serde_json::to_string(&ReportPreflightStatus::Stale).unwrap(),
        "\"STALE\""
    );
    assert_eq!(
        serde_json::to_string(&ClinicRole::ClinicAdminXcore).unwrap(),
        "\"clinic_admin_xcore\""
    );
    assert_eq!(
        ClinicRole::from_legacy_str("owner"),
        Some(ClinicRole::ClinicOwner)
    );
    assert!(ClinicRole::ClinicalDirector.is_clinic_portal_authorized());
    assert!(!ClinicRole::Dentist.is_clinic_portal_authorized());
}

#[test]
fn source_instance_key_computes_all_four_canonical_forms() {
    assert_eq!(
        SourceInstanceKey::compute("1.2.3", Some("1.2.3.4"), Some(2), Some(0)).as_str(),
        "sop:1.2.3.4:frame:2"
    );
    assert_eq!(
        SourceInstanceKey::compute("1.2.3", Some("1.2.3.4"), None, Some(0)).as_str(),
        "sop:1.2.3.4"
    );
    assert_eq!(
        SourceInstanceKey::compute("1.2.3", None, None, Some(3)).as_str(),
        "series:1.2.3:image:3"
    );
    assert_eq!(
        SourceInstanceKey::compute("1.2.3", None, None, None).as_str(),
        "series:1.2.3:legacy"
    );
}

#[test]
fn fdi_validation_enforces_permanent_teeth_and_periapical_requirement() {
    assert!(is_valid_fdi_tooth("11"));
    assert!(is_valid_fdi_tooth("48"));
    assert!(!is_valid_fdi_tooth("19"));
    assert!(!is_valid_fdi_tooth("51"));
    assert!(!is_valid_fdi_tooth("99"));

    let deduped = normalize_tooth_numbers(&[
        " 36 ".to_string(),
        "36".to_string(),
        "".to_string(),
        "46".to_string(),
    ]);
    assert_eq!(deduped, vec!["36", "46"]);

    assert!(validate_tooth_numbers(RadiographType::Periapical, &[]).is_err());
    assert!(validate_tooth_numbers(RadiographType::Panoramic, &[]).is_ok());
    assert!(validate_tooth_numbers(RadiographType::Periapical, &["36".to_string()]).is_ok());
    assert!(validate_tooth_numbers(RadiographType::Panoramic, &["99".to_string()]).is_err());
}

fn sample_case_item(order: i32, sop: &str) -> CaseItemInput {
    CaseItemInput {
        id: Some(Uuid::new_v4().to_string()),
        study_id: 10,
        series_id: Some(20),
        series_uid: "1.2.840.10008".to_string(),
        sop_instance_uid: Some(sop.to_string()),
        instance_number: Some(order + 1),
        frame_index: None,
        image_index: Some(order),
        source_kind: Some(SourceKind::Dicom),
        viewer_type: ViewerType::TwoD,
        radiograph_type: RadiographType::Periapical,
        tooth_numbers: vec!["36".to_string()],
        display_order: Some(order),
        title: Some(format!("PA {order}")),
        findings: None,
        structured_findings: Vec::new(),
    }
}

#[test]
fn case_item_validation_enforces_limits_uniqueness_and_findings() {
    assert_eq!(
        validate_case_items(&[]).unwrap_err().code,
        "case_items_required"
    );

    let too_many: Vec<_> = (0..=(MAX_CASE_ITEMS as i32))
        .map(|i| sample_case_item(i, &format!("sop-{i}")))
        .collect();
    assert_eq!(
        validate_case_items(&too_many).unwrap_err().code,
        "too_many_case_items"
    );

    let dup_order = vec![sample_case_item(0, "sop-a"), sample_case_item(0, "sop-b")];
    assert_eq!(
        validate_case_items(&dup_order).unwrap_err().code,
        "duplicate_display_order"
    );

    let dup_instance = vec![sample_case_item(0, "sop-a"), sample_case_item(1, "sop-a")];
    assert_eq!(
        validate_case_items(&dup_instance).unwrap_err().code,
        "duplicate_source_instance_key"
    );

    let valid =
        validate_case_items(&[sample_case_item(1, "sop-b"), sample_case_item(0, "sop-a")]).unwrap();
    assert_eq!(valid[0].display_order, 0);
    assert_eq!(valid[1].display_order, 1);
}

#[test]
fn structured_findings_validation_and_annotation_link_checks() {
    let f1 = StructuredFindingInput {
        id: Uuid::new_v4().to_string(),
        marker_number: 2,
        annotation_id: "ann-2".to_string(),
        measurement_id: Some("meas-2".to_string()),
        region: Some("Posterior".to_string()),
        tooth_numbers: vec!["36".to_string()],
        title: Some("Lesion".to_string()),
        description: "Apical radiolucency".to_string(),
        annotation_type: Some("circle".to_string()),
        display_order: Some(1),
    };
    let f2 = StructuredFindingInput {
        id: Uuid::new_v4().to_string(),
        marker_number: 1,
        annotation_id: "ann-1".to_string(),
        measurement_id: None,
        region: None,
        tooth_numbers: vec!["36".to_string()],
        title: None,
        description: "Caries".to_string(),
        annotation_type: Some("arrow".to_string()),
        display_order: Some(0),
    };

    let normalized = normalize_structured_findings(&[f1.clone(), f2]).unwrap();
    assert_eq!(normalized[0].marker_number, 1);
    assert_eq!(normalized[1].marker_number, 2);

    let mut dup_marker = f1.clone();
    dup_marker.id = Uuid::new_v4().to_string();
    assert_eq!(
        normalize_structured_findings(&[f1, dup_marker])
            .unwrap_err()
            .code,
        "duplicate_finding_marker"
    );

    let available: HashSet<String> = ["ann-1", "ann-2"].into_iter().map(String::from).collect();
    let issues = validate_finding_annotation_links(&normalized, &available);
    assert_eq!(issues.len(), 1);
    assert_eq!(issues[0].code, "finding_measurement_not_found");

    let available_all: HashSet<String> = ["ann-1", "ann-2", "meas-2"]
        .into_iter()
        .map(String::from)
        .collect();
    assert!(validate_finding_annotation_links(&normalized, &available_all).is_empty());
}

#[test]
fn annotation_validation_covers_2d_slice_3d_and_review_rules() {
    let mut arrow = AnnotationPayloadInput {
        id: "ann-1".to_string(),
        series_uid: "1.2.3".to_string(),
        viewer_type: "2d".to_string(),
        slice_axis: None,
        slice_index: None,
        annotation_type: "arrow".to_string(),
        coordinates: json!({
            "start": { "x": 0.1, "y": 0.2 },
            "end": { "x": 0.8, "y": 0.9 }
        }),
        metadata: json!({
            "finding_type": "caries",
            "severity": "S2"
        }),
        review_status: "draft".to_string(),
    };
    assert!(validate_annotation_payload(&arrow).valid);
    assert!(!has_required_review_metadata(&arrow));

    arrow.metadata = json!({
        "finding_type": "caries",
        "severity": "S2",
        "source_width": 1024,
        "source_height": 768,
        "tooth_number": "36",
        "surface": "occlusal"
    });
    assert!(has_required_review_metadata(&arrow));

    let bad_slice = AnnotationPayloadInput {
        id: "ann-slice".to_string(),
        series_uid: "1.2.3".to_string(),
        viewer_type: "slice".to_string(),
        slice_axis: Some("axial".to_string()),
        slice_index: Some(12),
        annotation_type: "measurement".to_string(),
        coordinates: json!({
            "points": [{ "x": 0.1, "y": 0.2 }, { "x": 0.5, "y": 0.6 }]
        }),
        metadata: json!({
            "anatomical_plane": "coronal",
            "slice_index": 12
        }),
        review_status: "draft".to_string(),
    };
    let slice_res = validate_annotation_payload(&bad_slice);
    assert!(!slice_res.valid);
    assert!(slice_res
        .errors
        .iter()
        .any(|e| e.contains("anatomical plane")));

    let brush_3d = AnnotationPayloadInput {
        id: "ann-brush".to_string(),
        series_uid: "1.2.3".to_string(),
        viewer_type: "3d".to_string(),
        slice_axis: None,
        slice_index: None,
        annotation_type: "brush".to_string(),
        coordinates: json!({
            "world_brush": {
                "centers": [[1.0, 2.0, 3.0]],
                "radius_mm": 2.5
            }
        }),
        metadata: json!({
            "finding_type": "periapical_lesion",
            "severity": "S3",
            "source_width": 512,
            "source_height": 512,
            "tooth_number": "46",
            "surface": "root",
            "lesion_volume_mm3": 14.2
        }),
        review_status: "submitted".to_string(),
    };
    assert!(validate_annotation_payload(&brush_3d).valid);
}

fn workspace_records() -> Vec<AnnotationPayloadInput> {
    serde_json::from_str(include_str!("../../../../contracts/workspace-records.json")).unwrap()
}

#[test]
fn the_shared_code_table_names_every_permanent_tooth_once() {
    let table: serde_json::Value =
        serde_json::from_str(include_str!("../../../../contracts/dental-codes.json")).unwrap();
    let teeth = table["teeth"].as_object().unwrap();
    for quadrant in 1..=4 {
        for position in 1..=8 {
            let tooth = format!("{quadrant}{position}");
            assert!(
                is_valid_fdi_tooth(&tooth) && teeth.contains_key(&tooth),
                "{tooth}"
            );
        }
    }
    let codes: HashSet<_> = teeth.values().map(|code| code.as_str().unwrap()).collect();
    assert_eq!(codes.len(), teeth.len(), "one code, one tooth");
}

#[test]
fn every_workspace_record_the_ui_writes_is_accepted() {
    for record in workspace_records() {
        let check = validate_annotation_payload(&record);
        assert!(check.valid, "{}: {:?}", record.id, check.errors);
    }
}

#[test]
fn workspace_records_need_real_geometry() {
    for record in workspace_records() {
        let mut empty = record.clone();
        empty.coordinates = json!({ "world_points": [] });
        assert!(!validate_annotation_payload(&empty).valid, "{}", record.id);
        let mut unknown = record.clone();
        unknown.metadata["measurement_kind"] = json!("lainnya");
        assert!(
            !validate_annotation_payload(&unknown).valid,
            "{}",
            record.id
        );
        let mut flat = record;
        flat.coordinates =
            json!({ "world_points": [[1, 2]], "world_start": [1, 2], "world_end": [3, 4] });
        assert!(!validate_annotation_payload(&flat).valid, "{}", flat.id);
    }
}

#[test]
fn a_missing_scan_axis_is_only_allowed_for_workspace_records() {
    let mut record = workspace_records()
        .into_iter()
        .find(|r| r.slice_axis.is_none())
        .unwrap();
    assert!(validate_annotation_payload(&record).valid);
    record
        .metadata
        .as_object_mut()
        .unwrap()
        .remove("record_schema");
    assert!(!validate_annotation_payload(&record).valid);
}

#[test]
fn a_jaw_joint_names_every_space_it_has_points_for() {
    let joint = workspace_records()
        .into_iter()
        .find(|r| r.metadata["measurement_kind"] == "jaw_joint")
        .expect("the contract has a joint");
    let check = |spaces: serde_json::Value| {
        let mut record = joint.clone();
        record.metadata["joint"]["spaces"] = spaces;
        validate_annotation_payload(&record).valid
    };
    assert!(check(json!(["front", "back"])));
    assert!(!check(json!(["front"])));
    assert!(!check(json!(["front", "front"])));
    assert!(!check(json!(["front", "side"])));
    assert!(!check(serde_json::Value::Null));
    let mut alone = joint.clone();
    alone.metadata["joint"]["spaces"] = json!([]);
    let poles = alone.coordinates["world_points"].as_array_mut().unwrap();
    poles.truncate(2);
    assert!(validate_annotation_payload(&alone).valid, "only its axis");
}

#[test]
fn a_segment_is_only_kept_when_its_voxels_add_up() {
    let segment = workspace_records()
        .into_iter()
        .find(|r| r.metadata["measurement_kind"] == "segment_volume")
        .expect("the contract has a segment");
    let check = |change: &dyn Fn(&mut serde_json::Value)| {
        let mut record = segment.clone();
        change(&mut record.coordinates["mask"]);
        validate_annotation_payload(&record).valid
    };
    assert!(check(&|_| {}));
    assert!(!check(&|mask| mask["count"] = json!(1)));
    assert!(!check(&|mask| mask["size"] = json!([1, 1, 1])));
    assert!(!check(
        &|mask| mask["size"] = json!([4294967295u64, 4294967295u64, 4])
    ));
    assert!(!check(&|mask| mask["runs"] = json!("not base64!")));
    assert!(!check(&|mask| mask["runs"] = json!("////////////")));
    assert!(!check(&|mask| *mask = serde_json::Value::Null));
}
