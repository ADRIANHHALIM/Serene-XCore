//! Single-image TIFF support shared by upload validation, previews and the viewer.
use std::io::Cursor;

use byteorder::{BigEndian, ByteOrder, LittleEndian};
use image::{DynamicImage, ImageFormat, RgbImage};
use tiff::{decoder::Decoder, tags::Tag};

use crate::error::ImagingError;

fn invalid(reason: impl std::fmt::Display) -> ImagingError {
    ImagingError::InvalidInput(format!("Invalid or unsupported TIFF: {reason}"))
}

pub fn decode_tiff(mut bytes: Vec<u8>) -> Result<DynamicImage, ImagingError> {
    let mut decoder = Decoder::new(Cursor::new(&bytes)).map_err(invalid)?;
    if decoder.more_images() {
        return Err(invalid("multiple pages"));
    }
    if decoder
        .get_tag_u32(Tag::PhotometricInterpretation)
        .map_err(invalid)?
        != 3
    {
        return image::load_from_memory_with_format(&bytes, ImageFormat::Tiff).map_err(invalid);
    }

    if decoder.get_tag_u32(Tag::BitsPerSample).map_err(invalid)? != 8
        || decoder
            .find_tag_unsigned::<u16>(Tag::SamplesPerPixel)
            .map_err(invalid)?
            .unwrap_or(1)
            != 1
    {
        return Err(invalid("expected one 8-bit palette index per pixel"));
    }
    let map = decoder.get_tag_u16_vec(Tag::ColorMap).map_err(invalid)?;
    if map.len() != 3 * 256 {
        return Err(invalid("invalid palette size"));
    }

    // tiff 0.11 rejects RGBPalette. Request the indices as Gray8 from the
    // standard strip/tile decoder, preserving LZW and predictor handling.
    // Only the owned decoding buffer changes. The stored file is untouched.
    let patched = match bytes.get(..4) {
        Some(b"II\x2a\x00") => expose_indices::<LittleEndian>(&mut bytes),
        Some(b"MM\x00\x2a") => expose_indices::<BigEndian>(&mut bytes),
        _ => None,
    };
    patched.ok_or_else(|| invalid("expected a classic TIFF palette directory"))?;
    let image = image::load_from_memory_with_format(&bytes, ImageFormat::Tiff).map_err(invalid)?;
    let indices = image
        .as_luma8()
        .ok_or_else(|| invalid("invalid palette indices"))?;
    let rgb = RgbImage::from_fn(indices.width(), indices.height(), |x, y| {
        let i = indices.get_pixel(x, y)[0] as usize;
        image::Rgb([0, 256, 512].map(|base| (map[base + i] >> 8) as u8))
    });
    Ok(DynamicImage::ImageRgb8(rgb))
}

// Classic TIFF stores this one SHORT inline in the first image directory.
fn expose_indices<B: ByteOrder>(bytes: &mut [u8]) -> Option<()> {
    let offset = B::read_u32(bytes.get(4..8)?) as usize;
    let directory = bytes.get_mut(offset..)?;
    let count = B::read_u16(directory.get(..2)?) as usize;
    for entry in directory.get_mut(2..2 + count * 12)?.chunks_exact_mut(12) {
        if B::read_u16(entry) == Tag::PhotometricInterpretation.to_u16() {
            if B::read_u16(&entry[2..]) != 3
                || B::read_u32(&entry[4..]) != 1
                || B::read_u16(&entry[8..]) != 3
            {
                return None;
            }
            B::write_u16(&mut entry[8..], 1);
            return Some(());
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn palette_override_requires_an_inline_short_in_a_complete_directory() {
        // Directory fragments only, no patient files or image data.
        for (little, mut directory) in [
            (
                true,
                vec![
                    73, 73, 42, 0, 8, 0, 0, 0, 1, 0, 6, 1, 3, 0, 1, 0, 0, 0, 3, 0, 0, 0,
                ],
            ),
            (
                false,
                vec![
                    77, 77, 0, 42, 0, 0, 0, 8, 0, 1, 1, 6, 0, 3, 0, 0, 0, 1, 0, 3, 0, 0,
                ],
            ),
        ] {
            let patch = |buf: &mut [u8]| {
                if little {
                    expose_indices::<LittleEndian>(buf)
                } else {
                    expose_indices::<BigEndian>(buf)
                }
            };
            for len in 0..directory.len() {
                assert!(patch(&mut directory[..len]).is_none());
            }
            let mut malformed = directory.clone();
            malformed[14..18].fill(255);
            assert!(patch(&mut malformed).is_none());
            assert!(patch(&mut directory).is_some());
            assert_eq!(directory[if little { 18 } else { 19 }], 1);
            assert!(patch(&mut directory).is_none());
        }
    }
}
