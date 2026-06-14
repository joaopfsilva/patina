//! Native export encoders. Phase 3 ships **16-bit RGB TIFF** — the lossless pro
//! deliverable. The GPU produces 16-bit sRGB-gamma data (the develop FBO read
//! back + output transform), JS writes it to a temp file, and Rust packs it into
//! a TIFF here. Kept separate from `raw` (decode) for clarity; in Phase 4 the
//! tiled exporter assembles tiles into the same 16-bit buffer before encoding.

use std::path::Path;

/// Encode an interleaved 16-bit RGB buffer to TIFF bytes (used by tests and the
/// file wrapper). `data.len()` must be `width * height * 3`.
fn encode_rgb16(data: Vec<u16>, width: u32, height: u32) -> Result<Vec<u8>, String> {
    let expected = width as usize * height as usize * 3;
    if data.len() != expected {
        return Err(format!("buffer is {} samples, expected {}", data.len(), expected));
    }
    let buf = image::ImageBuffer::<image::Rgb<u16>, _>::from_raw(width, height, data)
        .ok_or("buffer size did not match dimensions")?;
    let mut out = Vec::new();
    image::DynamicImage::ImageRgb16(buf)
        .write_to(&mut std::io::Cursor::new(&mut out), image::ImageFormat::Tiff)
        .map_err(|e| format!("tiff encode failed: {e}"))?;
    Ok(out)
}

/// Read an interleaved 16-bit RGB buffer (little-endian) from `in_path` and write
/// a 16-bit RGB TIFF to `out_path`. The temp input avoids a large IPC payload.
pub fn encode_tiff16_file(in_path: &str, out_path: &str, width: u32, height: u32) -> Result<(), String> {
    let bytes = std::fs::read(Path::new(in_path)).map_err(|e| format!("read failed: {e}"))?;
    let expected = width as usize * height as usize * 3 * 2;
    if bytes.len() != expected {
        return Err(format!("input is {} bytes, expected {}", bytes.len(), expected));
    }
    let data: Vec<u16> = bytes.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
    let tiff = encode_rgb16(data, width, height)?;
    std::fs::write(Path::new(out_path), &tiff).map_err(|e| format!("write failed: {e}"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    // A known 16-bit RGB buffer must round-trip: encode -> decode -> identical
    // pixels at full 16-bit depth (proves we really wrote 16-bit, not 8-bit).
    #[test]
    fn tiff16_round_trips_losslessly() {
        let (w, h) = (4u32, 3u32);
        // Distinct 16-bit values, including ones that 8-bit truncation would alias.
        let mut data = Vec::with_capacity((w * h * 3) as usize);
        for i in 0..(w * h) {
            data.push((i as u16) * 4096 + 123); // R: spans the 16-bit range
            data.push(65535 - (i as u16) * 2000); // G
            data.push((i as u16) * 257); // B
        }

        let tiff = encode_rgb16(data.clone(), w, h).expect("encode");
        let decoded = image::load_from_memory_with_format(&tiff, image::ImageFormat::Tiff).expect("decode");

        assert_eq!(decoded.width(), w);
        assert_eq!(decoded.height(), h);
        let rgb16 = decoded.to_rgb16();
        assert_eq!(rgb16.as_raw(), &data, "16-bit TIFF must round-trip exactly");

        // Sanity: at least one sample exceeds 8-bit, proving true 16-bit depth.
        assert!(data.iter().any(|&v| v > 255 && v % 256 != 0));
        eprintln!("TIFF16: {}x{} round-trip OK, {} bytes", w, h, tiff.len());
    }
}
