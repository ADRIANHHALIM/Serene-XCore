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

#[test]
fn protects_active_cache_and_counts_only_removed_files() {
    use xcore_imaging::vti::{enforce_volume_cache_budget, volume_cache_dir};
    let root = std::env::temp_dir().join(Uuid::new_v4().to_string());
    let active = root.join("active");
    let idle = root.join("idle");
    for study in [&active, &idle] {
        fs::create_dir_all(volume_cache_dir(study)).unwrap();
        fs::write(volume_cache_dir(study).join("volume_a.raw"), [0; 100]).unwrap();
        fs::write(study.join("source.vol"), [1; 50]).unwrap();
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        let locked = fs::OpenOptions::new()
            .read(true)
            .share_mode(1)
            .open(volume_cache_dir(&idle).join("volume_a.raw"))
            .unwrap();
        let freed = enforce_volume_cache_budget(&root, 100, Some(&active));
        drop(locked);
        if freed != 0 {
            fs::remove_dir_all(&root).unwrap();
            panic!("locked file counted as {freed} bytes freed");
        }
    }
    assert_eq!(enforce_volume_cache_budget(&root, 100, Some(&active)), 100);
    assert_eq!(enforce_volume_cache_budget(&root, 1, Some(&active)), 0);
    assert!(volume_cache_dir(&active).join("volume_a.raw").exists());
    assert!(idle.join("source.vol").exists());
    fs::remove_dir_all(root).unwrap();
}
