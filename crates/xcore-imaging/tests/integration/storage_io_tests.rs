use std::fs;
use std::path::Path;
use std::time::{Duration, SystemTime};

use dicom_core::{DataElement, PrimitiveValue, VR};
use dicom_dictionary_std::{tags, uids};
use dicom_object::{FileMetaTableBuilder, InMemDicomObject};
use sha2::{Digest, Sha256};
use uuid::Uuid;
use xcore_imaging::dicom::{open_dicom_robust, scan_study_directory};
use xcore_imaging::mmap_slice::render_2d_instance_png;
use xcore_imaging::storage_io::{
    compress_file_in_place_lossless, is_zstd_bytes, read_bytes_transparent,
    read_prefix_transparent, write_lossless_clinical_file, ZSTD_MAGIC,
};
use xcore_imaging::vti::{
    enforce_volume_cache_budget, safe_series_uid, touch_volume_cache_files, volume_cache_dir,
};

fn sha256_hex(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

fn build_ct_dicom_bytes(series_uid: &str, idx: i32, dim: u16) -> Vec<u8> {
    let sop_uid = format!("{series_uid}.{idx}");
    let mut obj = InMemDicomObject::new_empty();
    let mut put = |tag, vr, value: PrimitiveValue| obj.put(DataElement::new(tag, vr, value));
    put(tags::SERIES_INSTANCE_UID, VR::UI, series_uid.into());
    put(tags::SOP_INSTANCE_UID, VR::UI, sop_uid.clone().into());
    put(tags::SOP_CLASS_UID, VR::UI, uids::CT_IMAGE_STORAGE.into());
    put(tags::MODALITY, VR::CS, "CT".into());
    put(tags::INSTANCE_NUMBER, VR::IS, idx.to_string().into());
    put(
        tags::IMAGE_POSITION_PATIENT,
        VR::DS,
        format!("0.0\\0.0\\{:.2}", idx as f64 * 0.25).into(),
    );
    put(tags::PIXEL_SPACING, VR::DS, "0.25\\0.25".into());
    put(tags::RESCALE_SLOPE, VR::DS, "1.0".into());
    put(tags::RESCALE_INTERCEPT, VR::DS, "0.0".into());
    put(tags::ROWS, VR::US, dim.into());
    put(tags::COLUMNS, VR::US, dim.into());
    put(tags::BITS_ALLOCATED, VR::US, 16u16.into());
    put(tags::BITS_STORED, VR::US, 16u16.into());
    put(tags::HIGH_BIT, VR::US, 15u16.into());
    put(tags::PIXEL_REPRESENTATION, VR::US, 0u16.into());
    put(tags::SAMPLES_PER_PIXEL, VR::US, 1u16.into());

    let mut pixels = Vec::with_capacity((dim as usize) * (dim as usize) * 2);
    let center = dim as f32 * 0.5;
    let r_outer = dim as f32 * 0.38;
    let r_inner = dim as f32 * 0.22;
    for y in 0..dim {
        for x in 0..dim {
            let dx = x as f32 - center;
            let dy = y as f32 - center;
            let dist = (dx * dx + dy * dy).sqrt();
            let val: u16 = if dist > r_outer {
                0
            } else if dist > r_inner {
                1850 + ((x + y) % 16)
            } else {
                950 + ((x ^ y) % 8)
            };
            pixels.extend_from_slice(&val.to_le_bytes());
        }
    }
    put(tags::PIXEL_DATA, VR::OW, pixels.into());

    let mut out = Vec::new();
    obj.with_meta(
        FileMetaTableBuilder::new()
            .transfer_syntax(uids::EXPLICIT_VR_LITTLE_ENDIAN)
            .media_storage_sop_class_uid(uids::CT_IMAGE_STORAGE)
            .media_storage_sop_instance_uid(sop_uid),
    )
    .unwrap()
    .write_all(&mut out)
    .unwrap();
    out
}

fn set_mtime(path: &Path, time: SystemTime) {
    let f = fs::OpenOptions::new().write(true).open(path).unwrap();
    f.set_modified(time).unwrap();
}

#[test]
fn lossless_zstd_roundtrip_is_bit_for_bit_identical() {
    let dir = std::env::temp_dir().join(format!("xcore-zstd-rt-{}", Uuid::new_v4()));
    fs::create_dir_all(&dir).unwrap();

    let raw = build_ct_dicom_bytes("1.2.826.0.1.3680043.8.498.101", 1, 128);
    assert!(raw.len() > 32 * 1024);
    let expected_sha = sha256_hex(&raw);

    let dcm_path = dir.join("slice_0001.dcm");
    let outcome = write_lossless_clinical_file(&dcm_path, &raw).unwrap();
    assert!(outcome.compressed);
    assert_eq!(outcome.raw_bytes, raw.len());
    assert!(outcome.stored_bytes < raw.len());

    let on_disk = fs::read(&dcm_path).unwrap();
    assert_eq!(on_disk.len(), outcome.stored_bytes);
    assert!(is_zstd_bytes(&on_disk));
    assert_eq!(&on_disk[..4], &ZSTD_MAGIC);

    let decoded = read_bytes_transparent(&dcm_path).unwrap();
    assert_eq!(decoded, raw);
    assert_eq!(sha256_hex(&decoded), expected_sha);

    let prefix = read_prefix_transparent(&dcm_path, 132).unwrap();
    assert_eq!(prefix, &raw[..132]);

    fs::remove_dir_all(dir).ok();
}

#[test]
fn dicom_pipeline_reads_both_legacy_uncompressed_and_zstd_identically() {
    let dir_raw = std::env::temp_dir().join(format!("xcore-dcm-raw-{}", Uuid::new_v4()));
    let dir_zst = std::env::temp_dir().join(format!("xcore-dcm-zst-{}", Uuid::new_v4()));
    fs::create_dir_all(&dir_raw).unwrap();
    fs::create_dir_all(&dir_zst).unwrap();

    let uid = "1.2.826.0.1.3680043.8.498.102";
    for idx in 1..=3 {
        let bytes = build_ct_dicom_bytes(uid, idx, 128);
        let p_raw = dir_raw.join(format!("s{idx}.dcm"));
        let p_zst = dir_zst.join(format!("s{idx}.dcm"));
        fs::write(&p_raw, &bytes).unwrap();
        fs::write(&p_zst, &bytes).unwrap();

        let outcome = compress_file_in_place_lossless(&p_zst).unwrap();
        assert!(outcome.compressed);
        assert!(is_zstd_bytes(&fs::read(&p_zst).unwrap()));

        assert_eq!(
            &read_prefix_transparent(&p_raw, 132).unwrap()[128..132],
            b"DICM"
        );
        assert_eq!(
            &read_prefix_transparent(&p_zst, 132).unwrap()[128..132],
            b"DICM"
        );
        assert!(open_dicom_robust(&p_raw).is_ok());
        assert!(open_dicom_robust(&p_zst).is_ok());
    }

    let scan_raw = scan_study_directory(&dir_raw).unwrap();
    let scan_zst = scan_study_directory(&dir_zst).unwrap();
    assert_eq!(scan_raw.series.len(), 1);
    assert_eq!(scan_zst.series.len(), 1);
    assert_eq!(scan_raw.series[0].instances.len(), 3);
    assert_eq!(scan_zst.series[0].instances.len(), 3);

    let png_raw = render_2d_instance_png(&dir_raw.join("s2.dcm")).unwrap();
    let png_zst = render_2d_instance_png(&dir_zst.join("s2.dcm")).unwrap();
    assert_eq!(png_raw, png_zst);

    fs::remove_dir_all(dir_raw).ok();
    fs::remove_dir_all(dir_zst).ok();
}

#[test]
fn skips_small_already_compressed_incompressible_and_is_idempotent() {
    let dir = std::env::temp_dir().join(format!("xcore-zstd-skip-{}", Uuid::new_v4()));
    fs::create_dir_all(&dir).unwrap();

    // 1. Small file (< 16 KB) stays uncompressed
    let small_path = dir.join("small.dcm");
    let small_bytes = vec![0x42u8; 8 * 1024];
    let small_out = write_lossless_clinical_file(&small_path, &small_bytes).unwrap();
    assert!(!small_out.compressed);
    assert!(!is_zstd_bytes(&fs::read(&small_path).unwrap()));

    // 2. Already-compressed extension (.jpg / .png) stays untouched
    let jpg_path = dir.join("pano.jpg");
    let jpg_bytes = vec![0x11u8; 32 * 1024];
    let jpg_out = write_lossless_clinical_file(&jpg_path, &jpg_bytes).unwrap();
    assert!(!jpg_out.compressed);
    assert_eq!(fs::read(&jpg_path).unwrap(), jpg_bytes);

    // 3. Incompressible high-entropy payload triggers anti-expansion (< 92%) guard
    let mut rng: u64 = 0x9E37_79B9_7F4A_7C15;
    let mut noisy = vec![0u8; 48 * 1024];
    for b in &mut noisy {
        rng ^= rng << 13;
        rng ^= rng >> 7;
        rng ^= rng << 17;
        *b = (rng & 0xFF) as u8;
    }
    let noisy_path = dir.join("noisy.dcm");
    let noisy_out = write_lossless_clinical_file(&noisy_path, &noisy).unwrap();
    assert!(!noisy_out.compressed);
    assert_eq!(fs::read(&noisy_path).unwrap(), noisy);

    // 4. Idempotent in-place compression does not double-compress Zstd files
    let dcm_path = dir.join("idempotent.dcm");
    let dcm_raw = build_ct_dicom_bytes("1.2.826.0.1.3680043.8.498.103", 1, 128);
    fs::write(&dcm_path, &dcm_raw).unwrap();
    let first = compress_file_in_place_lossless(&dcm_path).unwrap();
    assert!(first.compressed);
    let after_first = fs::read(&dcm_path).unwrap();
    let second = compress_file_in_place_lossless(&dcm_path).unwrap();
    assert!(!second.compressed);
    assert_eq!(fs::read(&dcm_path).unwrap(), after_first);
    assert_eq!(read_bytes_transparent(&dcm_path).unwrap(), dcm_raw);

    fs::remove_dir_all(dir).ok();
}

#[test]
fn touch_volume_cache_updates_meta_and_raw_without_changing_vti_etag_mtime() {
    let dir = std::env::temp_dir().join(format!("xcore-touch-{}", Uuid::new_v4()));
    fs::create_dir_all(volume_cache_dir(&dir)).unwrap();

    let vti = volume_cache_dir(&dir).join(format!("volume_{}.vti", safe_series_uid("s1")));
    let raw = volume_cache_dir(&dir).join(format!("volume_{}.raw", safe_series_uid("s1")));
    let meta = volume_cache_dir(&dir).join(format!("volume_{}.meta.json", safe_series_uid("s1")));
    let other_raw = volume_cache_dir(&dir).join(format!("volume_{}.raw", safe_series_uid("s10")));

    fs::write(&vti, b"vti-data").unwrap();
    fs::write(&raw, b"raw-data").unwrap();
    fs::write(&meta, b"{}").unwrap();
    fs::write(&other_raw, b"other-raw").unwrap();

    let old_time = SystemTime::now() - Duration::from_secs(3600);
    set_mtime(&vti, old_time);
    set_mtime(&raw, old_time);
    set_mtime(&meta, old_time);
    set_mtime(&other_raw, old_time);

    let vti_before = fs::metadata(&vti).unwrap().modified().unwrap();
    let other_before = fs::metadata(&other_raw).unwrap().modified().unwrap();

    touch_volume_cache_files(&dir, Some("s1"));

    let vti_after = fs::metadata(&vti).unwrap().modified().unwrap();
    let raw_after = fs::metadata(&raw).unwrap().modified().unwrap();
    let meta_after = fs::metadata(&meta).unwrap().modified().unwrap();
    let other_after = fs::metadata(&other_raw).unwrap().modified().unwrap();

    assert_eq!(
        vti_after, vti_before,
        ".vti mtime must stay unchanged so ETag stays stable"
    );
    assert!(raw_after > old_time, ".raw mtime must refresh on read");
    assert!(
        meta_after > old_time,
        ".meta.json mtime must refresh on read"
    );
    assert_eq!(
        other_after, other_before,
        "unrelated series s10 must not be touched"
    );

    fs::remove_dir_all(dir).ok();
}

#[test]
fn enforce_volume_cache_budget_evicts_oldest_group_and_keeps_zstd_sources_intact() {
    let root = std::env::temp_dir().join(format!("xcore-lru-root-{}", Uuid::new_v4()));
    let study_old = root.join("study_old");
    let study_new = root.join("study_new");
    fs::create_dir_all(volume_cache_dir(&study_old)).unwrap();
    fs::create_dir_all(volume_cache_dir(&study_new)).unwrap();

    // Source clinical files (Zstd compressed) must never be evicted
    let src_old = study_old.join("slice001.dcm");
    let raw_dcm = build_ct_dicom_bytes("1.2.826.0.1.3680043.8.498.104", 1, 128);
    write_lossless_clinical_file(&src_old, &raw_dcm).unwrap();

    let old_files = [
        volume_cache_dir(&study_old).join("volume_s1.raw"),
        volume_cache_dir(&study_old).join("volume_s1.vti"),
        volume_cache_dir(&study_old).join("volume_s1.meta.json"),
    ];
    let new_files = [
        volume_cache_dir(&study_new).join("volume_s2.raw"),
        volume_cache_dir(&study_new).join("volume_s2.vti"),
        volume_cache_dir(&study_new).join("volume_s2.meta.json"),
    ];

    let older = SystemTime::now() - Duration::from_secs(7200);
    for p in &old_files {
        fs::write(p, vec![0xAAu8; 4096]).unwrap();
        set_mtime(p, older);
    }
    for p in &new_files {
        fs::write(p, vec![0xBBu8; 4096]).unwrap();
    }

    // Budget allows only 1 study's cache (~12 KB)
    let freed = enforce_volume_cache_budget(&root, 14 * 1024, Some(&study_new));
    assert_eq!(freed, 3 * 4096);

    for p in &old_files {
        assert!(
            !p.exists(),
            "evicted cache file should be removed: {}",
            p.display()
        );
    }
    for p in &new_files {
        assert!(
            p.exists(),
            "newer/protected cache file should remain: {}",
            p.display()
        );
    }
    assert!(
        src_old.exists(),
        "source clinical DICOM must never be evicted"
    );
    assert_eq!(read_bytes_transparent(&src_old).unwrap(), raw_dcm);

    fs::remove_dir_all(root).ok();
}
