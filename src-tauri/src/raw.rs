//! Native RAW decode via libraw (vendored and statically compiled by
//! `libraw-rs-sys`, so there's no system dependency). libraw handles Fujifilm
//! X-Trans — including *compressed* RAF — plus essentially every other RAW
//! format. We call the C API directly to use the camera white balance and, for
//! the editing proxy, libraw's fast half-size mode (which skips the expensive
//! X-Trans demosaic). Full dimensions are always reported so export can
//! re-decode at full resolution.

use libraw_sys as sys;
use std::ffi::c_void;
use std::path::Path;

pub struct DecodedRaw {
    pub full_width: u32,
    pub full_height: u32,
    pub width: u32,
    pub height: u32,
    pub jpeg: Vec<u8>,
}

struct RawPixels {
    width: u32,
    height: u32,
    colors: usize,
    data: Vec<u8>,
}

/// Decode `path` to an sRGB JPEG. `max_edge > 0` returns a downscaled editing
/// proxy decoded in libraw half-size mode (fast); `max_edge == 0` decodes the
/// full resolution with the full demosaic (for export).
pub fn decode_raw_to_jpeg(path: &str, max_edge: u32) -> Result<DecodedRaw, String> {
    let bytes = std::fs::read(Path::new(path)).map_err(|e| format!("read failed: {e}"))?;
    let fast = max_edge > 0;
    let raw = decode_libraw(&bytes, fast)?;

    if raw.colors != 3 {
        return Err(format!("expected 3-channel RGB, got {} channels", raw.colors));
    }

    // In half-size mode the output is ~half per axis; the true full size is
    // double (aspect preserved). Full decodes report their exact size.
    let (full_width, full_height) = if fast {
        (raw.width * 2, raw.height * 2)
    } else {
        (raw.width, raw.height)
    };

    let full = image::RgbImage::from_raw(raw.width, raw.height, raw.data)
        .ok_or("decoded buffer size did not match dimensions")?;

    let img = if max_edge > 0 && raw.width.max(raw.height) > max_edge {
        let scale = max_edge as f32 / raw.width.max(raw.height) as f32;
        let nw = ((raw.width as f32 * scale).round() as u32).max(1);
        let nh = ((raw.height as f32 * scale).round() as u32).max(1);
        image::imageops::resize(&full, nw, nh, image::imageops::FilterType::Triangle)
    } else {
        full
    };

    let (width, height) = (img.width(), img.height());
    let mut jpeg = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg, 92)
        .encode(img.as_raw(), width, height, image::ExtendedColorType::Rgb8)
        .map_err(|e| format!("jpeg encode failed: {e}"))?;

    Ok(DecodedRaw { full_width, full_height, width, height, jpeg })
}

/// Run libraw end-to-end, copying the processed RGB out before freeing libraw's
/// buffers. `bytes` must outlive the call (libraw reads it during unpack).
fn decode_libraw(bytes: &[u8], half_size: bool) -> Result<RawPixels, String> {
    unsafe {
        let data = sys::libraw_init(0);
        if data.is_null() {
            return Err("libraw_init returned null".into());
        }

        let result = decode_libraw_inner(data, bytes, half_size);
        sys::libraw_close(data);
        result
    }
}

unsafe fn decode_libraw_inner(
    data: *mut sys::libraw_data_t,
    bytes: &[u8],
    half_size: bool,
) -> Result<RawPixels, String> {
    let code = sys::libraw_open_buffer(data, bytes.as_ptr() as *const c_void, bytes.len());
    if code != 0 {
        return Err(format!("libraw_open_buffer failed: {code}"));
    }

    (*data).params.use_camera_wb = 1; // match the camera's recorded white balance
    (*data).params.output_color = 1; // sRGB
    (*data).params.output_bps = 8;
    (*data).params.half_size = if half_size { 1 } else { 0 };
    (*data).params.no_auto_bright = 0;

    let code = sys::libraw_unpack(data);
    if code != 0 {
        return Err(format!("libraw_unpack failed: {code}"));
    }
    let code = sys::libraw_dcraw_process(data);
    if code != 0 {
        return Err(format!("libraw_dcraw_process failed: {code}"));
    }

    let mut err = 0;
    let img = sys::libraw_dcraw_make_mem_image(data, &mut err);
    if img.is_null() || err != 0 {
        return Err(format!("libraw_dcraw_make_mem_image failed: {err}"));
    }

    let width = (*img).width as u32;
    let height = (*img).height as u32;
    let colors = (*img).colors as usize;
    let size = (*img).data_size as usize;
    let data_vec = std::slice::from_raw_parts((*img).data.as_ptr(), size).to_vec();
    sys::libraw_dcraw_clear_mem(img);

    Ok(RawPixels { width, height, colors, data: data_vec })
}

#[cfg(test)]
mod tests {
    use super::*;

    // Decodes the real Fujifilm X-T2 X-Trans sample (gitignored) when present.
    // Run from src-tauri/: `cargo test --release -- --nocapture`.
    #[test]
    fn decodes_fuji_xtrans_sample() {
        let path = "../public/sample-xt2.raf";
        if !Path::new(path).exists() {
            eprintln!("skipping: {path} not present");
            return;
        }

        let t = std::time::Instant::now();
        let proxy = decode_raw_to_jpeg(path, 3840).expect("proxy decode");
        eprintln!(
            "PROXY: {}x{} (full {}x{}) -> {} KB in {:?}",
            proxy.width,
            proxy.height,
            proxy.full_width,
            proxy.full_height,
            proxy.jpeg.len() / 1024,
            t.elapsed()
        );
        assert!(proxy.width.max(proxy.height) <= 3840);
        assert!(proxy.full_width > 6000 && proxy.full_height > 4000);

        let t = std::time::Instant::now();
        let full = decode_raw_to_jpeg(path, 0).expect("full decode");
        eprintln!(
            "FULL:  {}x{} -> {} KB in {:?}",
            full.full_width,
            full.full_height,
            full.jpeg.len() / 1024,
            t.elapsed()
        );
        assert!(full.full_width > 6000 && full.full_height > 4000, "expected ~6032x4028");
        assert_eq!(full.width, full.full_width);
    }
}
