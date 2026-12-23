use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};

use byteorder::{LittleEndian, WriteBytesExt};
use dicom_core::{DataElement, PrimitiveValue, VR};
use dicom_dictionary_std::{tags, uids};
use dicom_object::{FileMetaTableBuilder, InMemDicomObject};
use uuid::Uuid;
use xcore_imaging::dicom::scan_study_directory;
use xcore_imaging::mmap_slice::MmapVolume;
use xcore_imaging::vti::{
    bilateral_denoise_3d_vti, convert_series_to_vti, enforce_volume_cache_budget,
    find_cached_vti_for_quality, hu_to_normalized, prune_stale_series_vti_caches, read_vti_zlib,
    remove_floating_debris_3d, resample_x_fastest_box, safe_series_uid, trim_fov_cylinder_rim,
    volume_cache_dir, write_volume_cache, write_vti_zlib, QualityPreset, VolumeCacheMeta,
    RAW_DTYPE_U16,
};

struct TempDir(PathBuf);

impl TempDir {
    fn new(prefix: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("xcore-{prefix}-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }

    fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn write_ct_slice(path: &Path, series_uid: &str, idx: i32, raw_u16_value: u16) {
    let sop_uid = format!("{series_uid}.{idx}");
    let mut obj = InMemDicomObject::new_empty();
    obj.put(DataElement::new(
        tags::SERIES_INSTANCE_UID,
        VR::UI,
        PrimitiveValue::from(series_uid),
    ));
    obj.put(DataElement::new(
        tags::SOP_INSTANCE_UID,
        VR::UI,
        PrimitiveValue::from(sop_uid.clone()),
    ));
    obj.put(DataElement::new(
        tags::SOP_CLASS_UID,
        VR::UI,
        PrimitiveValue::from(uids::CT_IMAGE_STORAGE),
    ));
    obj.put(DataElement::new(
        tags::MODALITY,
        VR::CS,
        PrimitiveValue::from("CT"),
    ));
    obj.put(DataElement::new(
        tags::INSTANCE_NUMBER,
        VR::IS,
        PrimitiveValue::from(idx.to_string()),
    ));
    obj.put(DataElement::new(
        tags::IMAGE_POSITION_PATIENT,
        VR::DS,
        PrimitiveValue::from(format!("0.0\\0.0\\{:.2}", (idx as f64) * 0.5)),
    ));
    obj.put(DataElement::new(
        tags::PIXEL_SPACING,
        VR::DS,
        PrimitiveValue::from("0.25\\0.25"),
    ));
    obj.put(DataElement::new(
        tags::RESCALE_SLOPE,
        VR::DS,
        PrimitiveValue::from("1.0"),
    ));
    obj.put(DataElement::new(
        tags::RESCALE_INTERCEPT,
        VR::DS,
        PrimitiveValue::from("-1000.0"),
    ));
    obj.put(DataElement::new(
        tags::ROWS,
        VR::US,
        PrimitiveValue::from(4u16),
    ));
    obj.put(DataElement::new(
        tags::COLUMNS,
        VR::US,
        PrimitiveValue::from(4u16),
    ));
    obj.put(DataElement::new(
        tags::BITS_ALLOCATED,
        VR::US,
        PrimitiveValue::from(16u16),
    ));
    obj.put(DataElement::new(
        tags::BITS_STORED,
        VR::US,
        PrimitiveValue::from(16u16),
    ));
    obj.put(DataElement::new(
        tags::HIGH_BIT,
        VR::US,
        PrimitiveValue::from(15u16),
    ));
    obj.put(DataElement::new(
        tags::PIXEL_REPRESENTATION,
        VR::US,
        PrimitiveValue::from(0u16),
    ));
    obj.put(DataElement::new(
        tags::SAMPLES_PER_PIXEL,
        VR::US,
        PrimitiveValue::from(1u16),
    ));

    let mut pixel_bytes = Vec::with_capacity(16 * 2);
    for _ in 0..16 {
        pixel_bytes.extend_from_slice(&raw_u16_value.to_le_bytes());
    }
    obj.put(DataElement::new(
        tags::PIXEL_DATA,
        VR::OW,
        PrimitiveValue::from(pixel_bytes),
    ));

    obj.with_meta(
        FileMetaTableBuilder::new()
            .transfer_syntax(uids::EXPLICIT_VR_LITTLE_ENDIAN)
            .media_storage_sop_class_uid(uids::CT_IMAGE_STORAGE)
            .media_storage_sop_instance_uid(sop_uid),
    )
    .unwrap()
    .write_to_file(path)
    .unwrap();
}

#[test]
fn vti_zlib_roundtrip_preserves_header_dimensions_spacing_and_voxels() {
    let tmp = TempDir::new("vti-roundtrip");
    let vti_path = tmp.path().join("test.vti");
    let dims = [4, 3, 2];
    let spacing = [0.25, 0.25, 0.5];
    let origin = [-1.0, -2.0, 3.0];
    let voxels: Vec<f32> = (0..24).map(|i| i as f32 / 23.0).collect();

    write_vti_zlib(&vti_path, &voxels, dims, spacing, origin).unwrap();

    let raw_xml = fs::read(&vti_path).unwrap();
    let header_str = String::from_utf8_lossy(&raw_xml[..raw_xml.len().min(600)]);
    assert!(header_str.contains("VTKFile type=\"ImageData\""));
    assert!(header_str.contains("compressor=\"vtkZLibDataCompressor\""));
    assert!(header_str.contains("WholeExtent=\"0 3 0 2 0 1\""));

    let (decoded, dec_dims, dec_spacing, dec_origin) = read_vti_zlib(&vti_path).unwrap();
    assert_eq!(dec_dims, dims);
    assert!((dec_spacing[0] - 0.25).abs() < 1e-5);
    assert!((dec_spacing[2] - 0.5).abs() < 1e-5);
    assert!((dec_origin[2] - 3.0).abs() < 1e-5);
    assert_eq!(decoded.len(), voxels.len());
    for (a, b) in decoded.iter().zip(voxels.iter()) {
        assert!((a - b).abs() < 1e-6);
    }
}

#[test]
fn dicom_3d_series_converts_to_vti_and_mmap_cache_with_hu_rescale() {
    let tmp = TempDir::new("dicom-vti");
    // raw 0 -> -1000 HU (0.0); raw 1000 -> 0 HU (0.25); raw 2000 -> 1000 HU (0.50)
    write_ct_slice(&tmp.path().join("s1.dcm"), "1.2.3.ct", 1, 0);
    write_ct_slice(&tmp.path().join("s2.dcm"), "1.2.3.ct", 2, 1000);
    write_ct_slice(&tmp.path().join("s3.dcm"), "1.2.3.ct", 3, 2000);

    let scanned = scan_study_directory(tmp.path()).unwrap();
    assert_eq!(scanned.series.len(), 1);

    let mut stages = Vec::new();
    let converted = convert_series_to_vti(
        tmp.path(),
        &scanned.series[0],
        QualityPreset::Standard,
        |stage, progress| stages.push((stage.to_string(), progress)),
    )
    .unwrap();

    assert!(converted.vti_path.exists());
    assert!(converted.raw_path.exists());
    assert!(converted.meta_path.exists());
    assert_eq!(converted.dimensions, [4, 4, 3]);
    assert_eq!(stages.last().unwrap().1, 100);

    let (decoded, dims, _, _) = read_vti_zlib(&converted.vti_path).unwrap();
    assert_eq!(dims, [4, 4, 3]);
    assert!((decoded[0] - hu_to_normalized(-1000.0)).abs() < 1e-5);
    assert!((decoded[16] - hu_to_normalized(0.0)).abs() < 1e-5);
    assert!((decoded[32] - hu_to_normalized(1000.0)).abs() < 1e-5);
}

#[test]
fn morita_vol_converts_to_vti_and_mmap_cache() {
    let tmp = TempDir::new("morita-vti");
    let xml = b"<?xml version='1.0' encoding='Shift_JIS' ?><JmVolume><Attribute><tfXGridSize value=\"0.25\"/><tfYGridSize value=\"0.25\"/><tfZGridSize value=\"0.25\"/></Attribute></JmVolume>";
    let mut f = File::create(tmp.path().join("CT_0.vol")).unwrap();
    f.write_u32::<LittleEndian>(17).unwrap();
    f.write_all(b"JmVolumeVersion=1").unwrap();
    f.write_u32::<LittleEndian>(xml.len() as u32).unwrap();
    f.write_all(xml).unwrap();
    f.write_u32::<LittleEndian>(8).unwrap();
    f.write_all(b"CArray3D").unwrap();
    for bound in [0i32, 3, 0, 3, 0, 3] {
        f.write_i32::<LittleEndian>(bound).unwrap();
    }
    for i in 0..64i16 {
        f.write_i16::<LittleEndian>(i * 10 - 100).unwrap();
    }
    drop(f);

    let scanned = scan_study_directory(tmp.path()).unwrap();
    let converted = convert_series_to_vti(
        tmp.path(),
        &scanned.series[0],
        QualityPreset::High,
        |_, _| {},
    )
    .unwrap();
    assert_eq!(converted.dimensions, [4, 4, 4]);
    // z runs fastest in the file and x in the cache; the brightest voxel is kept as it is.
    let (values, range) = read_native(&converted.meta_path);
    assert_eq!(range, [-100.0, 530.0]);
    assert_eq!(
        [values[0], values[1], values[16], values[63]].map(f64::round),
        [-100.0, 60.0, -90.0, 530.0]
    );
    let (decoded, dims, _, _) = read_vti_zlib(&converted.vti_path).unwrap();
    assert_eq!(dims, [4, 4, 4]);
    assert_eq!(decoded.len(), 64);
}

/// Every stored number of a `.raw`, turned back into scanner values.
fn read_native(meta_path: &Path) -> (Vec<f64>, [f64; 2]) {
    let meta: VolumeCacheMeta = serde_json::from_slice(&fs::read(meta_path).unwrap()).unwrap();
    let [low, high] = meta.raw_range.expect("range is recorded");
    let bytes = fs::read(meta_path.with_file_name(&meta.raw_file)).unwrap();
    let values = bytes
        .chunks_exact(2)
        .map(|b| low + f64::from(u16::from_le_bytes([b[0], b[1]])) / 65535.0 * (high - low))
        .collect();
    (values, [low, high])
}

#[test]
fn grey_values_beyond_the_hounsfield_range_survive_for_reading_and_measuring() {
    let tmp = TempDir::new("wide-range");
    let uid = "1.2.3.wide";
    // Air, bone, enamel and a metal crown of a CBCT whose scale does not stop at 3000.
    let raws = [0u16, 2000, 9000, 14711];
    for (i, raw) in raws.into_iter().enumerate() {
        write_ct_slice(
            &tmp.path().join(format!("s{i}.dcm")),
            uid,
            i as i32 + 1,
            raw,
        );
    }
    let scanned = scan_study_directory(tmp.path()).unwrap();
    let series = &scanned.series[0];
    let converted =
        convert_series_to_vti(tmp.path(), series, QualityPreset::Standard, |_, _| {}).unwrap();
    let (values, range) = read_native(&converted.meta_path);
    assert_eq!(range, [-1000.0, 13711.0]);
    for (slice, raw) in raws.into_iter().enumerate() {
        let native = values[slice * 16];
        assert_eq!(native.round(), f64::from(raw) - 1000.0, "slice {slice}");
    }
    // Windows and thresholds of the server keep their own scale.
    let samples = MmapVolume::open(&converted.meta_path)
        .unwrap()
        .sample_normalized();
    assert!((samples[16] - hu_to_normalized(1000.0)).abs() < 1e-3);
    assert!(samples[32] > 1.0, "enamel is no longer cut off at 3000");

    // A copy from before the range was recorded has lost these values, so it is made again.
    let mut old: serde_json::Value =
        serde_json::from_slice(&fs::read(&converted.meta_path).unwrap()).unwrap();
    old.as_object_mut().unwrap().remove("raw_range");
    fs::write(&converted.meta_path, old.to_string()).unwrap();
    fs::write(&converted.raw_path, vec![0u8; 4 * 4 * 4 * 2]).unwrap();
    assert!(find_cached_vti_for_quality(tmp.path(), uid, QualityPreset::Standard).is_none());
    convert_series_to_vti(tmp.path(), series, QualityPreset::Standard, |_, _| {}).unwrap();
    assert_eq!(read_native(&converted.meta_path).0[48].round(), 13711.0);
}

#[test]
fn canonical_u16_raw_reuses_across_quality_tiers_and_prunes_stale_files() {
    let tmp = TempDir::new("u16-cache-tiers");
    let uid = "1.2.3.tier";
    let safe = safe_series_uid(uid);
    write_ct_slice(&tmp.path().join("s1.dcm"), uid, 1, 0);
    write_ct_slice(&tmp.path().join("s2.dcm"), uid, 2, 1000);
    write_ct_slice(&tmp.path().join("s3.dcm"), uid, 3, 2000);

    // Plant stale legacy multi-tier and orphan tmp files
    fs::create_dir_all(volume_cache_dir(tmp.path())).unwrap();
    let stale_vti = volume_cache_dir(tmp.path()).join(format!("volume_{safe}_fast.vti"));
    let orphan_tmp = volume_cache_dir(tmp.path()).join(format!("volume_{safe}.vti.tmp"));
    fs::write(&stale_vti, b"stale").unwrap();
    fs::write(&orphan_tmp, b"partial").unwrap();
    let hours_ago = std::time::SystemTime::now() - std::time::Duration::from_secs(2 * 60 * 60);
    fs::File::options()
        .write(true)
        .open(&orphan_tmp)
        .unwrap()
        .set_modified(hours_ago)
        .unwrap();
    let busy_tmp = volume_cache_dir(tmp.path()).join(format!("volume_{safe}.vti.other.tmp"));
    fs::write(&busy_tmp, b"being written by another conversion").unwrap();

    let scanned = scan_study_directory(tmp.path()).unwrap();
    let first = convert_series_to_vti(
        tmp.path(),
        &scanned.series[0],
        QualityPreset::Standard,
        |_, _| {},
    )
    .unwrap();

    // Canonical .raw uses 2 bytes/voxel (u16) instead of 4 bytes/voxel (f32)
    let raw_len = fs::metadata(&first.raw_path).unwrap().len();
    assert_eq!(raw_len, (4 * 4 * 3 * 2) as u64);
    assert!(!stale_vti.exists(), "stale tier vti must be pruned");
    assert!(!orphan_tmp.exists(), "orphan tmp must be pruned");
    assert!(
        busy_tmp.exists(),
        "a conversion still running must keep its file"
    );

    let meta: VolumeCacheMeta =
        serde_json::from_slice(&fs::read(&first.meta_path).unwrap()).unwrap();
    assert_eq!(meta.raw_dtype.as_deref(), Some(RAW_DTYPE_U16));
    assert_eq!(meta.vti_quality.as_deref(), Some("standard"));

    // Fast-path cache lookup hits Standard and misses High
    assert!(find_cached_vti_for_quality(tmp.path(), uid, QualityPreset::Standard).is_some());
    assert!(find_cached_vti_for_quality(tmp.path(), uid, QualityPreset::High).is_none());

    // MmapVolume reads u16 raw cleanly
    let vol = MmapVolume::open(&first.meta_path).unwrap();
    let samples = vol.sample_normalized();
    assert_eq!(samples.len(), 48);
    assert!((samples[0] - hu_to_normalized(-1000.0)).abs() < 1e-4);
    assert!((samples[16] - hu_to_normalized(0.0)).abs() < 1e-4);

    // Switching to High reuses the canonical .raw (same mtime/length) and updates vti_quality
    let raw_mtime_before = fs::metadata(&first.raw_path).unwrap().modified().unwrap();
    let second = convert_series_to_vti(
        tmp.path(),
        &scanned.series[0],
        QualityPreset::High,
        |_, _| {},
    )
    .unwrap();
    let raw_mtime_after = fs::metadata(&second.raw_path).unwrap().modified().unwrap();
    assert_eq!(
        raw_mtime_before, raw_mtime_after,
        "canonical .raw should be reused without rewrite"
    );
    assert!(find_cached_vti_for_quality(tmp.path(), uid, QualityPreset::High).is_some());
    assert_eq!(prune_stale_series_vti_caches(tmp.path(), &safe), 0);
}

#[test]
fn volume_cache_budget_evicts_oldest_derived_caches_without_touching_dicom() {
    let root = TempDir::new("cache-budget");
    let old_study = root.path().join("study_old");
    let active_study = root.path().join("study_active");
    fs::create_dir_all(&old_study).unwrap();
    fs::create_dir_all(&active_study).unwrap();

    // Original DICOM files must never be evicted
    let old_dicom = old_study.join("slice1.dcm");
    let active_dicom = active_study.join("slice1.dcm");
    fs::write(&old_dicom, vec![1u8; 2048]).unwrap();
    fs::write(&active_dicom, vec![2u8; 2048]).unwrap();

    let voxels = vec![0.5f32; 1024];
    write_volume_cache(&old_study, "s1", &voxels, [16, 8, 8], [0.5; 3], [0.0; 3]).unwrap();
    fs::write(
        volume_cache_dir(&old_study).join("volume_s1.vti"),
        vec![3u8; 4096],
    )
    .unwrap();

    write_volume_cache(&active_study, "s2", &voxels, [16, 8, 8], [0.5; 3], [0.0; 3]).unwrap();
    fs::write(
        volume_cache_dir(&active_study).join("volume_s2.vti"),
        vec![4u8; 4096],
    )
    .unwrap();

    // Budget smaller than combined derived caches forces eviction of old_study only
    let freed = enforce_volume_cache_budget(root.path(), 7000, Some(&active_study));
    assert!(freed > 0);
    assert!(
        !volume_cache_dir(&old_study).join("volume_s1.vti").exists(),
        "old derived vti evicted"
    );
    assert!(
        !volume_cache_dir(&old_study).join("volume_s1.raw").exists(),
        "old derived raw evicted"
    );
    assert!(
        old_dicom.exists(),
        "original DICOM in evicted study must be preserved"
    );
    assert!(
        volume_cache_dir(&active_study)
            .join("volume_s2.vti")
            .exists(),
        "active study cache protected"
    );
    assert!(active_dicom.exists(), "active study DICOM preserved");
}

/// Simulates VTK.js `XMLReader.extractAppendedData` + `BinaryHelper.extractBinary`:
/// `prefixRegex = /^\s*<AppendedData\s+encoding="raw">\s*_/m`
/// `suffixRegex = /\n\s*<\/AppendedData>/m`
fn simulate_vtkjs_extract_binary(vti_bytes: &[u8]) -> &[u8] {
    let marker = b"<AppendedData encoding=\"raw\">";
    let marker_pos = vti_bytes
        .windows(marker.len())
        .position(|w| w == marker)
        .expect("missing <AppendedData encoding=\"raw\">");
    let data_start = vti_bytes[marker_pos + marker.len()..]
        .iter()
        .position(|&b| b == b'_')
        .expect("missing '_' delimiter")
        + marker_pos
        + marker.len()
        + 1;

    let closing = b"</AppendedData>";
    let closing_pos = vti_bytes[data_start..]
        .windows(closing.len())
        .position(|w| w == closing)
        .expect("missing </AppendedData>")
        + data_start;

    // Walk backward across all whitespace (matching JS `\s*`) and require a preceding `\n`
    let mut scan = closing_pos;
    let mut suffix_start = None;
    while scan > data_start {
        let prev = vti_bytes[scan - 1];
        if prev == b'\n' {
            suffix_start = Some(scan - 1);
            scan -= 1;
        } else if matches!(prev, b' ' | b'\t' | b'\r' | 0x0b | 0x0c) {
            scan -= 1;
        } else {
            break;
        }
    }
    let data_end = suffix_start.expect("missing newline before </AppendedData>");
    &vti_bytes[data_start..data_end]
}

fn assert_strict_vtkjs_zlib_binary(vti_bytes: &[u8], expected_dims: [usize; 3]) -> Vec<u8> {
    use byteorder::ReadBytesExt;
    use flate2::read::ZlibDecoder;
    use std::io::{Cursor, Read};

    let binary = simulate_vtkjs_extract_binary(vti_bytes);
    let mut cur = Cursor::new(binary);
    let num_blocks = cur.read_u32::<LittleEndian>().unwrap() as usize;
    let block_size = cur.read_u32::<LittleEndian>().unwrap() as usize;
    let last_block_size = cur.read_u32::<LittleEndian>().unwrap() as usize;
    assert!(num_blocks >= 1);
    assert!(block_size > 0);
    assert!(last_block_size > 0 && last_block_size <= block_size);

    let mut comp_sizes = Vec::with_capacity(num_blocks);
    for _ in 0..num_blocks {
        comp_sizes.push(cur.read_u32::<LittleEndian>().unwrap() as usize);
    }

    let header_len = (3 + num_blocks) * 4;
    let payload_len: usize = comp_sizes.iter().sum();
    assert!(
        binary.len() >= header_len + payload_len,
        "VTK.js extracted binary buffer ({}) is shorter than header+compressed payload ({})",
        binary.len(),
        header_len + payload_len
    );

    let mut decompressed = Vec::new();
    let mut offset = header_len;
    let mut last_block = Vec::new();
    for (i, comp_len) in comp_sizes.iter().enumerate() {
        let end = offset + *comp_len;
        assert!(
            end <= binary.len(),
            "block {i} ({offset}..{end}) exceeds extracted buffer length {}",
            binary.len()
        );
        let slice = &binary[offset..end];
        assert_eq!(slice[0], 0x78, "block {i} must start with zlib CMF 0x78");
        let mut decoder = ZlibDecoder::new(slice);
        decoder.read_to_end(&mut decompressed).unwrap();
        if i + 1 == num_blocks {
            last_block = slice.to_vec();
        }
        offset = end;
    }

    let expected_bytes = expected_dims[0] * expected_dims[1] * expected_dims[2] * 4;
    assert_eq!(decompressed.len(), expected_bytes);
    last_block
}

#[test]
fn vti_binary_trailer_survives_vtkjs_suffix_regex_when_last_zlib_byte_is_newline() {
    use flate2::{write::ZlibEncoder, Compression};

    // Deterministically craft a Float32 payload whose level-5 zlib output ends in 0x0a ('\n'),
    // reproducing the exact VTK.js `/\n\s*<\/AppendedData>/m` truncation bug seen on RSGM_P0193.
    let dims = [8, 8, 4];
    let n = dims[0] * dims[1] * dims[2];
    let mut trigger_voxels: Option<Vec<f32>> = None;
    for seed in 0u32..4096 {
        let voxels: Vec<f32> = (0..n)
            .map(|i| {
                ((i as u32).wrapping_mul(2654435761).wrapping_add(seed) & 0xffff) as f32 / 65535.0
            })
            .collect();
        let mut raw = Vec::with_capacity(n * 4);
        for &v in &voxels {
            raw.extend_from_slice(&v.to_le_bytes());
        }
        let mut enc = ZlibEncoder::new(Vec::new(), Compression::new(5));
        enc.write_all(&raw).unwrap();
        let comp = enc.finish().unwrap();
        if comp.last() == Some(&b'\n') {
            trigger_voxels = Some(voxels);
            break;
        }
    }
    let voxels =
        trigger_voxels.expect("must find deterministic payload whose zlib stream ends in 0x0a");

    let tmp = TempDir::new("vti-newline-adler");
    let vti_path = tmp.path().join("edge.vti");
    write_vti_zlib(&vti_path, &voxels, dims, [0.5, 0.5, 0.5], [0.0, 0.0, 0.0]).unwrap();

    let vti_bytes = fs::read(&vti_path).unwrap();
    let last_block = assert_strict_vtkjs_zlib_binary(&vti_bytes, dims);
    assert_eq!(
        last_block.last(),
        Some(&b'\n'),
        "regression test must exercise a final zlib block ending in 0x0a"
    );

    let (decoded, dec_dims, _, _) = read_vti_zlib(&vti_path).unwrap();
    assert_eq!(dec_dims, dims);
    assert_eq!(decoded, voxels);
}

#[test]
fn box_resampling_preserves_thin_cortical_walls_and_sharp_anatomical_edges() {
    let dims = [64, 64, 64];
    let [nx, ny, nz] = dims;
    let mut vol = vec![0.0f32; nx * ny * nz];

    // Place a 1-voxel thin cortical sheet on an odd X plane (x = 31) that stride-2 sampling would drop.
    for z in 10..54 {
        for y in 10..54 {
            vol[31 + nx * (y + ny * z)] = 1.0;
        }
    }

    let (down, out_dims, out_spacing) =
        resample_x_fastest_box(&vol, dims, [0.25, 0.25, 0.25], QualityPreset::Standard);
    assert!(out_dims[0] < dims[0] && out_dims[0] >= 36);
    assert!(out_spacing[0] > 0.35 && out_spacing[0] < 0.45);
    let peak_after_resample = down.iter().copied().fold(0.0f32, f32::max);
    assert!(
        peak_after_resample > 0.45,
        "thin 1-voxel cortical wall must survive box resampling (peak={peak_after_resample})"
    );

    // Sharp tooth/bone step edge must remain crisp (single-voxel transition, no Gaussian smear).
    let mut step_vol = vec![0.0f32; nx * ny * nz];
    for z in 0..nz {
        for y in 0..ny {
            for x in 32..nx {
                step_vol[x + nx * (y + ny * z)] = 1.0;
            }
        }
    }
    let (step_down, s_dims, _) =
        resample_x_fastest_box(&step_vol, dims, [0.25, 0.25, 0.25], QualityPreset::Standard);
    let [ox, oy, oz] = s_dims;
    let mid_row = (oz / 2) * ox * oy + (oy / 2) * ox;
    let row = &step_down[mid_row..mid_row + ox];
    let transition_voxels = row.iter().filter(|&&v| v > 0.05 && v < 0.95).count();
    assert!(
        transition_voxels <= 2,
        "box resampling must keep anatomical step edges crisp without Gaussian blur (transition={transition_voxels})"
    );
    assert_eq!(row[0], 0.0);
    assert_eq!(row[ox - 1], 1.0);
}

#[test]
fn bilateral_filter_smooths_flat_sandpaper_noise_while_preserving_sharp_bone_edges() {
    let dims = [20, 20, 20];
    let [nx, ny, nz] = dims;
    let mut vol = vec![0.0f32; nx * ny * nz];

    // Left half (x < 10): air (0.0). Right half (x >= 10): cortical bone (0.65) with +-0.015 quantum noise.
    for z in 0..nz {
        for y in 0..ny {
            for x in 10..nx {
                let sign = if (x + y + z) % 2 == 0 {
                    0.015f32
                } else {
                    -0.015f32
                };
                vol[x + nx * (y + ny * z)] = 0.65 + sign;
            }
        }
    }

    let denoised = bilateral_denoise_3d_vti(&vol, dims, 0.04);
    let mid_row = 10 * nx * ny + 10 * nx;

    // Sharp anatomical boundary between air (x=9) and bone (x=10) must NOT bleed across the step!
    assert_eq!(
        denoised[mid_row + 9],
        0.0,
        "air next to cortical edge must stay 0.0"
    );
    assert!(
        (denoised[mid_row + 10] - 0.65).abs() < 0.02,
        "cortical edge voxel must stay crisp (~0.65), got {}",
        denoised[mid_row + 10]
    );

    // Interior flat-bone sandpaper noise variance must drop strongly.
    let mut var_before = 0.0f64;
    let mut var_after = 0.0f64;
    let mut count = 0usize;
    for z in 4..16 {
        for y in 4..16 {
            for x in 12..18 {
                let idx = x + nx * (y + ny * z);
                var_before += ((vol[idx] - 0.65) as f64).powi(2);
                var_after += ((denoised[idx] - 0.65) as f64).powi(2);
                count += 1;
            }
        }
    }
    var_before /= count as f64;
    var_after /= count as f64;
    assert!(
        var_after < var_before * 0.20,
        "bilateral filter must strongly damp flat-bone sandpaper noise ({var_after} vs {var_before})"
    );
}

#[test]
fn fov_rim_trim_and_connected_components_preserve_maxilla_mandible_and_remove_debris() {
    let dims = [40, 40, 24];
    let [nx, ny, nz] = dims;
    let mut vol = vec![0.0f32; nx * ny * nz];
    let cx = (nx - 1) as f32 * 0.5;
    let cy = (ny - 1) as f32 * 0.5;
    let r_fov = 18.0f32;

    // Populate circular FOV cylinder with soft tissue (0.25) and bright ring artifact at the rim (r in 16..18).
    for z in 0..nz {
        for y in 0..ny {
            for x in 0..nx {
                let r = ((x as f32 - cx).powi(2) + (y as f32 - cy).powi(2)).sqrt();
                let idx = x + nx * (y + ny * z);
                if r <= r_fov {
                    vol[idx] = if r >= r_fov - 1.5 { 0.80 } else { 0.25 };
                }
            }
        }
    }

    // Two large spatially separated anatomical structures: maxilla (z=14..21) and mandible (z=2..9).
    for z in 14..21 {
        for y in 14..26 {
            for x in 14..26 {
                vol[x + nx * (y + ny * z)] = 0.72;
            }
        }
    }
    for z in 2..9 {
        for y in 14..26 {
            for x in 14..26 {
                vol[x + nx * (y + ny * z)] = 0.72;
            }
        }
    }

    // Small disconnected floating debris blob (2x2x2 = 8 voxels) near corner inside FOV.
    for z in 10..12 {
        for y in 8..10 {
            for x in 18..20 {
                vol[x + nx * (y + ny * z)] = 0.78;
            }
        }
    }

    let trimmed = trim_fov_cylinder_rim(&mut vol, dims, 3);
    assert!(
        trimmed > 0,
        "circular FOV rim ring-artifact must be trimmed"
    );
    // Rim artifact voxel at (x=37, y=20, z=12) must now be 0.0
    assert_eq!(vol[37 + nx * (20 + ny * 12)], 0.0);

    let (removed_comps, removed_voxels) = remove_floating_debris_3d(&mut vol, dims, 0.38);
    assert!(
        removed_comps >= 1 && removed_voxels >= 8,
        "floating debris must be removed"
    );

    // Debris voxel must be zeroed
    assert_eq!(vol[18 + nx * (8 + ny * 10)], 0.0);
    // BOTH maxilla and mandible must remain completely intact!
    assert!(
        (vol[20 + nx * (20 + ny * 17)] - 0.72).abs() < 1e-5,
        "maxilla must be preserved"
    );
    assert!(
        (vol[20 + nx * (20 + ny * 5)] - 0.72).abs() < 1e-5,
        "mandible must be preserved"
    );
}
