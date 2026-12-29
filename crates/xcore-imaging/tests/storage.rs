use std::fs;
use uuid::Uuid;
use xcore_imaging::storage_io::{compress_file_in_place_lossless, read_bytes_transparent};

#[test]
fn preserves_raw_and_precompressed_sources() {
    let dir = std::env::temp_dir().join(Uuid::new_v4().to_string());
    fs::create_dir(&dir).unwrap();
    let path = dir.join("sample.vol");
    let mut raw = vec![0u8; 1048576];
    let mut state = 42u32;
    for byte in &mut raw[..524288] {
        state = state.wrapping_mul(1664525).wrapping_add(1013904223);
        *byte = (state >> 24) as u8;
    }
    for level in [1, 3, 5, 7, 9] {
        let encoded = zstd::bulk::compress(&raw, level).unwrap();
        println!("level {level}: {}", encoded.len());
        assert_eq!(zstd::bulk::decompress(&encoded, raw.len()).unwrap(), raw);
    }
    fs::write(&path, &raw).unwrap();
    let first = compress_file_in_place_lossless(&path).unwrap();
    assert!(first.compressed && first.stored_bytes > 16384);
    let stored = fs::read(&path).unwrap();
    let second = compress_file_in_place_lossless(&path).unwrap();
    assert!(!second.compressed);
    assert_eq!(second.stored_bytes, stored.len());
    assert_eq!(fs::read(&path).unwrap(), stored);
    assert_eq!(read_bytes_transparent(&path).unwrap(), raw);
    fs::remove_dir_all(dir).unwrap();
}
