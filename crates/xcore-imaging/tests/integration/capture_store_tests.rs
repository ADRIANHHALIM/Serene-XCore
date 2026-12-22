use std::fs;
use std::io::Cursor;

use image::{ImageFormat, Rgba, RgbaImage};
use uuid::Uuid;
use xcore_imaging::capture_store::{
    transcode_to_lossless_webp, CaptureBlobStore, LocalCaptureBlobStore,
};

fn build_synthetic_radiograph_png(width: u32, height: u32) -> (RgbaImage, Vec<u8>) {
    let mut img = RgbaImage::new(width, height);
    for y in 0..height {
        for x in 0..width {
            // Smooth dental cortical gradient + sharp enamel band + bone trabeculae
            let base = ((x * 180 / width.max(1)) + (y * 60 / height.max(1))) as u8;
            let crown = if x > width / 3 && x < (2 * width) / 3 && y > height / 4 && y < height / 2
            {
                235
            } else {
                base.saturating_add(((x ^ y) & 0x07) as u8)
            };
            img.put_pixel(x, y, Rgba([crown, crown, crown, 255]));
        }
    }
    let mut png_bytes = Vec::new();
    img.write_to(&mut Cursor::new(&mut png_bytes), ImageFormat::Png)
        .unwrap();
    (img, png_bytes)
}

#[test]
fn lossless_webp_transcode_is_bit_identical_smaller_than_png_and_deduplicates_by_sha256() {
    let (original_rgba, png_bytes) = build_synthetic_radiograph_png(512, 384);
    let transcoded = transcode_to_lossless_webp(&png_bytes).expect("lossless webp transcode");

    assert_eq!(transcoded.width, 512);
    assert_eq!(transcoded.height, 384);
    assert_eq!(transcoded.sha256.len(), 64);
    assert_eq!(&transcoded.bytes[0..4], b"RIFF");
    assert_eq!(&transcoded.bytes[8..12], b"WEBP");

    // Decode back and verify 100% bit-identical pixels
    let decoded = image::load_from_memory(&transcoded.bytes)
        .expect("decode webp")
        .to_rgba8();
    assert_eq!(decoded.dimensions(), original_rgba.dimensions());
    assert_eq!(
        decoded.as_raw(),
        original_rgba.as_raw(),
        "lossless WebP must be 100% bit-identical per pixel"
    );

    // Compression ratio check on radiograph-like data
    assert!(
        transcoded.bytes.len() < png_bytes.len(),
        "expected lossless WebP ({} B) < PNG ({} B)",
        transcoded.bytes.len(),
        png_bytes.len()
    );

    // LocalCaptureBlobStore deduplication & cleanup
    let root = std::env::temp_dir().join(format!("xcore-cap-store-{}", Uuid::new_v4()));
    fs::create_dir_all(&root).unwrap();
    let store = LocalCaptureBlobStore::new(&root);

    let first = store.put_lossless_webp(11, &transcoded).unwrap();
    assert!(!first.deduplicated);
    assert!(store.exists(&first.storage_key));

    let second = store.put_lossless_webp(11, &transcoded).unwrap();
    assert!(second.deduplicated);
    assert_eq!(first.storage_key, second.storage_key);

    let loaded = store.get_bytes(&first.storage_key).unwrap();
    assert_eq!(loaded, transcoded.bytes);

    assert!(store.delete_key(&first.storage_key).unwrap());
    assert!(!store.exists(&first.storage_key));
    assert!(!store.delete_key(&first.storage_key).unwrap());

    // Reject too-small images (< 64px)
    let (_, tiny_png) = build_synthetic_radiograph_png(32, 32);
    assert!(transcode_to_lossless_webp(&tiny_png).is_err());

    let _ = fs::remove_dir_all(root);
}
