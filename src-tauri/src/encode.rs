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
        return Err(format!(
            "buffer is {} samples, expected {}",
            data.len(),
            expected
        ));
    }
    let buf = image::ImageBuffer::<image::Rgb<u16>, _>::from_raw(width, height, data)
        .ok_or("buffer size did not match dimensions")?;
    let mut out = Vec::new();
    image::DynamicImage::ImageRgb16(buf)
        .write_to(
            &mut std::io::Cursor::new(&mut out),
            image::ImageFormat::Tiff,
        )
        .map_err(|e| format!("tiff encode failed: {e}"))?;
    Ok(out)
}

/// Read an interleaved 16-bit RGB buffer (little-endian) from `in_path` and write
/// a 16-bit RGB TIFF to `out_path`. The temp input avoids a large IPC payload.
pub fn encode_tiff16_file(
    in_path: &str,
    out_path: &str,
    width: u32,
    height: u32,
) -> Result<(), String> {
    let bytes = std::fs::read(Path::new(in_path)).map_err(|e| format!("read failed: {e}"))?;
    let expected = width as usize * height as usize * 3 * 2;
    if bytes.len() != expected {
        return Err(format!(
            "input is {} bytes, expected {}",
            bytes.len(),
            expected
        ));
    }
    let data: Vec<u16> = bytes
        .chunks_exact(2)
        .map(|c| u16::from_le_bytes([c[0], c[1]]))
        .collect();
    let tiff = encode_rgb16(data, width, height)?;
    std::fs::write(Path::new(out_path), &tiff).map_err(|e| format!("write failed: {e}"))?;
    Ok(())
}

// --- Phase 4: tiled assembly. The GPU renders the output in tiles; rather than
// hold the whole 100 MP result in JS, each tile is scattered into a raster
// scratch file on disk, which is encoded to TIFF at the end. JS only ever holds
// one tile at a time.

/// Create/truncate the raster scratch file to the final 16-bit RGB size (sparse).
pub fn export_open(raw_path: &str, width: u32, height: u32) -> Result<(), String> {
    let len = width as u64 * height as u64 * 3 * 2;
    let f = std::fs::File::create(raw_path).map_err(|e| format!("create failed: {e}"))?;
    f.set_len(len).map_err(|e| format!("set_len failed: {e}"))?;
    Ok(())
}

/// Scatter one tile (16-bit RGB at `data_path`) into the raster scratch file at
/// (x0,y0): each tile row is written at its raster offset.
pub fn export_write_tile(
    raw_path: &str,
    data_path: &str,
    full_width: u32,
    x0: u32,
    y0: u32,
    tile_w: u32,
    tile_h: u32,
) -> Result<(), String> {
    use std::io::{Seek, SeekFrom, Write};
    let bytes = std::fs::read(data_path).map_err(|e| format!("tile read failed: {e}"))?;
    let row_bytes = tile_w as usize * 3 * 2;
    if bytes.len() != row_bytes * tile_h as usize {
        return Err(format!(
            "tile is {} bytes, expected {}",
            bytes.len(),
            row_bytes * tile_h as usize
        ));
    }
    let mut f = std::fs::OpenOptions::new()
        .write(true)
        .open(raw_path)
        .map_err(|e| format!("open failed: {e}"))?;
    let stride = full_width as u64 * 3 * 2;
    for r in 0..tile_h as u64 {
        let off = (y0 as u64 + r) * stride + x0 as u64 * 3 * 2;
        f.seek(SeekFrom::Start(off))
            .map_err(|e| format!("seek failed: {e}"))?;
        let start = r as usize * row_bytes;
        f.write_all(&bytes[start..start + row_bytes])
            .map_err(|e| format!("write failed: {e}"))?;
    }
    Ok(())
}

/// Encode the assembled raster scratch file to a 16-bit TIFF, then delete it.
pub fn export_finalize(
    raw_path: &str,
    out_path: &str,
    width: u32,
    height: u32,
) -> Result<(), String> {
    encode_tiff16_file(raw_path, out_path, width, height)?;
    std::fs::remove_file(raw_path).ok();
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
        let decoded =
            image::load_from_memory_with_format(&tiff, image::ImageFormat::Tiff).expect("decode");

        assert_eq!(decoded.width(), w);
        assert_eq!(decoded.height(), h);
        let rgb16 = decoded.to_rgb16();
        assert_eq!(rgb16.as_raw(), &data, "16-bit TIFF must round-trip exactly");

        // Sanity: at least one sample exceeds 8-bit, proving true 16-bit depth.
        assert!(data.iter().any(|&v| v > 255 && v % 256 != 0));
        eprintln!("TIFF16: {}x{} round-trip OK, {} bytes", w, h, tiff.len());
    }

    // Two side-by-side tiles scattered into a 4x2 raster must assemble into the
    // correct full image — proves the tiled-export offsets are right.
    #[test]
    fn tiled_assembly_places_tiles_correctly() {
        let dir = std::env::temp_dir();
        let raw = dir.join("lr_test_raw.bin");
        let (w, h) = (4u32, 2u32);
        export_open(raw.to_str().unwrap(), w, h).unwrap();

        // Each 2x2 tile, row-major: px0=(0,0) px1=(1,0) px2=(0,1) px3=(1,1).
        let mk = |base: u16| -> Vec<u8> {
            let mut v = Vec::new();
            for i in 0..4u16 {
                let val = base + i * 1000;
                v.extend_from_slice(&val.to_le_bytes());
                v.extend_from_slice(&(val / 2).to_le_bytes());
                v.extend_from_slice(&(val / 3).to_le_bytes());
            }
            v
        };
        let ta = dir.join("lr_test_ta.bin");
        let tb = dir.join("lr_test_tb.bin");
        std::fs::write(&ta, mk(10000)).unwrap();
        std::fs::write(&tb, mk(20000)).unwrap();
        export_write_tile(raw.to_str().unwrap(), ta.to_str().unwrap(), w, 0, 0, 2, 2).unwrap();
        export_write_tile(raw.to_str().unwrap(), tb.to_str().unwrap(), w, 2, 0, 2, 2).unwrap();

        let out = dir.join("lr_test_out.tif");
        export_finalize(raw.to_str().unwrap(), out.to_str().unwrap(), w, h).unwrap();
        assert!(!raw.exists(), "scratch file should be removed by finalize");

        let img = image::open(&out).unwrap().to_rgb16();
        // Tile A in columns 0-1, tile B in columns 2-3.
        assert_eq!(img.get_pixel(0, 0)[0], 10000);
        assert_eq!(img.get_pixel(0, 0)[1], 5000); // G = R/2
        assert_eq!(img.get_pixel(1, 0)[0], 11000);
        assert_eq!(img.get_pixel(0, 1)[0], 12000);
        assert_eq!(img.get_pixel(1, 1)[0], 13000);
        assert_eq!(img.get_pixel(2, 0)[0], 20000);
        assert_eq!(img.get_pixel(3, 0)[0], 21000);
        assert_eq!(img.get_pixel(3, 1)[0], 23000);

        for f in [&ta, &tb, &out] {
            std::fs::remove_file(f).ok();
        }
    }
}
