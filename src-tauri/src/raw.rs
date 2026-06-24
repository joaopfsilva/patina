//! Native RAW decode via libraw (vendored and statically compiled by
//! `libraw-rs-sys`, so there's no system dependency). libraw handles Fujifilm
//! X-Trans — including *compressed* RAF — plus essentially every other RAW
//! format. We call the C API directly to use the camera white balance and, for
//! the editing proxy, libraw's fast half-size mode (which skips the expensive
//! X-Trans demosaic). Full dimensions are always reported so export can
//! re-decode at full resolution.

use libraw_sys as sys;
use std::ffi::c_void;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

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

/// 16-bit **linear** RGB straight from libraw (no tone curve), for the float pipeline.
struct RawPixels16 {
    width: u32,
    height: u32,
    colors: usize,
    /// Interleaved RGB, linear, 0..=65535 (white level mapped to 65535).
    data: Vec<u16>,
}

/// Result of a 16-bit decode written to a temp file as raw **f16 RGBA** (the
/// lossless GPU transport — never routed through an 8-bit/JPEG/PNG codec).
pub struct DecodedRawF16 {
    pub full_width: u32,
    pub full_height: u32,
    pub width: u32,
    pub height: u32,
    /// Canonical path to the `.f16rgba` temp file (caller reads then deletes it).
    pub path: PathBuf,
}

// Per-process unique suffix for temp files, so concurrent decodes never collide.
static TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

/// Decode `path` to an sRGB JPEG. `max_edge > 0` returns a downscaled editing
/// proxy decoded in libraw half-size mode (fast); `max_edge == 0` decodes the
/// full resolution with the full demosaic (for export).
pub fn decode_raw_to_jpeg(path: &str, max_edge: u32) -> Result<DecodedRaw, String> {
    let bytes = std::fs::read(Path::new(path)).map_err(|e| format!("read failed: {e}"))?;
    let fast = max_edge > 0;
    let raw = decode_libraw(&bytes, fast)?;

    if raw.colors != 3 {
        return Err(format!(
            "expected 3-channel RGB, got {} channels",
            raw.colors
        ));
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

    Ok(DecodedRaw {
        full_width,
        full_height,
        width,
        height,
        jpeg,
    })
}

/// Decode `path` to **16-bit linear** RGB, convert to **f16 RGBA**, and write the
/// raw buffer to a temp file ($TMPDIR/lr_<pid>_<n>_<kind>.f16rgba). Returns
/// metadata + the canonical path; the frontend memory-maps it straight into an
/// `RGBA16F` texture (no lossy step). `max_edge > 0` returns the half-size proxy.
pub fn decode_raw_to_f16(path: &str, max_edge: u32, kind: &str) -> Result<DecodedRawF16, String> {
    let bytes = std::fs::read(Path::new(path)).map_err(|e| format!("read failed: {e}"))?;
    let fast = max_edge > 0;
    let raw = decode_libraw16(&bytes, fast)?;

    if raw.colors != 3 {
        return Err(format!(
            "expected 3-channel RGB, got {} channels",
            raw.colors
        ));
    }

    let (full_width, full_height) = if fast {
        (raw.width * 2, raw.height * 2)
    } else {
        (raw.width, raw.height)
    };

    let full = image::ImageBuffer::<image::Rgb<u16>, _>::from_raw(raw.width, raw.height, raw.data)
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

    // RGB u16 linear (0..=65535) -> RGBA f16 normalized to 0..1 (white = 1.0).
    // Little-endian bytes: Tauri desktop targets (macOS x86_64/aarch64) are LE,
    // and the frontend reads a host-endian Uint16Array, so the two agree.
    let src = img.as_raw();
    let mut out = Vec::with_capacity((width as usize) * (height as usize) * 4 * 2);
    let one = half::f16::from_f32(1.0).to_le_bytes();
    for px in src.chunks_exact(3) {
        for &c in px {
            let h = half::f16::from_f32(c as f32 / 65535.0).to_le_bytes();
            out.extend_from_slice(&h);
        }
        out.extend_from_slice(&one); // opaque alpha
    }

    let n = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let fname = format!("lr_{}_{}_{}.f16rgba", std::process::id(), n, kind);
    let temp = std::env::temp_dir().join(fname);
    std::fs::write(&temp, &out).map_err(|e| format!("temp write failed: {e}"))?;
    // Canonicalize so the path resolves to /private/var/... on macOS, matching the
    // fs-plugin read scope (/private/**); falls back to the raw path elsewhere.
    let path = std::fs::canonicalize(&temp).unwrap_or(temp);

    Ok(DecodedRawF16 {
        full_width,
        full_height,
        width,
        height,
        path,
    })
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

    Ok(RawPixels {
        width,
        height,
        colors,
        data: data_vec,
    })
}

/// 16-bit **linear** sibling of `decode_libraw`: same camera-WB / sRGB-primary
/// path, but `output_bps = 16` with a unity gamma curve (`gamm = [1,1]`) so the
/// result is scene-linear, full-precision RGB for the float pipeline.
fn decode_libraw16(bytes: &[u8], half_size: bool) -> Result<RawPixels16, String> {
    unsafe {
        let data = sys::libraw_init(0);
        if data.is_null() {
            return Err("libraw_init returned null".into());
        }
        let result = decode_libraw16_inner(data, bytes, half_size);
        sys::libraw_close(data);
        result
    }
}

unsafe fn decode_libraw16_inner(
    data: *mut sys::libraw_data_t,
    bytes: &[u8],
    half_size: bool,
) -> Result<RawPixels16, String> {
    let code = sys::libraw_open_buffer(data, bytes.as_ptr() as *const c_void, bytes.len());
    if code != 0 {
        return Err(format!("libraw_open_buffer failed: {code}"));
    }

    (*data).params.use_camera_wb = 1; // match the camera's recorded white balance
    (*data).params.output_color = 1; // sRGB primaries
    (*data).params.output_bps = 16; // 16-bit output
    (*data).params.gamm[0] = 1.0; // linear gamma: power 1.0 ...
    (*data).params.gamm[1] = 1.0; // ... and unity toe slope (no tone curve)
    (*data).params.half_size = if half_size { 1 } else { 0 };
    (*data).params.no_auto_bright = 0; // keep the same baseline exposure as the 8-bit proxy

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
    let size = (*img).data_size as usize; // bytes
    let bytes_slice = std::slice::from_raw_parts((*img).data.as_ptr(), size);
    // libraw emits native-endian u16; Tauri desktop targets are little-endian.
    let data16: Vec<u16> = bytes_slice
        .chunks_exact(2)
        .map(|c| u16::from_le_bytes([c[0], c[1]]))
        .collect();
    sys::libraw_dcraw_clear_mem(img);

    Ok(RawPixels16 {
        width,
        height,
        colors,
        data: data16,
    })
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
        assert!(
            full.full_width > 6000 && full.full_height > 4000,
            "expected ~6032x4028"
        );
        assert_eq!(full.width, full.full_width);
    }

    fn srgb_to_linear(c: f64) -> f64 {
        if c <= 0.04045 {
            c / 12.92
        } else {
            ((c + 0.055) / 1.055).powf(2.4)
        }
    }

    // Proves the 16-bit path is true *linear* full-precision data: it is the
    // de-gamma'd form of the 8-bit sRGB decode, and uses far more than 256 levels.
    #[test]
    fn decodes_16bit_linear_with_real_latitude() {
        let path = "../public/sample-xt2.raf";
        if !Path::new(path).exists() {
            eprintln!("skipping: {path} not present");
            return;
        }
        let bytes = std::fs::read(path).expect("read sample");

        let lin = decode_libraw16(&bytes, true).expect("16-bit decode");
        let srgb = decode_libraw(&bytes, true).expect("8-bit decode");
        assert_eq!(lin.colors, 3);
        assert_eq!((lin.width, lin.height), (srgb.width, srgb.height));
        assert_eq!(lin.data.len(), srgb.data.len());

        // 16-bit precision: many more than the 256 levels an 8-bit buffer can hold.
        use std::collections::HashSet;
        let distinct: HashSet<u16> = lin.data.iter().copied().take(300_000).collect();
        assert!(
            distinct.len() > 256,
            "expected >256 distinct 16-bit levels, got {}",
            distinct.len()
        );

        // Linearity: lin_normalized ≈ srgbToLinear(srgb_normalized) per channel.
        // Midtones must be *darker* in linear than the gamma-encoded 8-bit value.
        let mut max_err = 0.0f64;
        let mut darker = 0usize;
        let mut samples = 0usize;
        for i in (0..lin.data.len()).step_by(997) {
            let l = lin.data[i] as f64 / 65535.0;
            let s = srgb.data[i] as f64 / 255.0;
            max_err = max_err.max((l - srgb_to_linear(s)).abs());
            if s > 0.2 && s < 0.95 && l < s {
                darker += 1;
            }
            if s > 0.2 && s < 0.95 {
                samples += 1;
            }
        }
        assert!(
            max_err < 0.05,
            "16-bit buffer should be the linear form of the 8-bit sRGB (max_err={max_err})"
        );
        assert!(
            darker * 100 > samples * 95,
            "linear midtones should sit below sRGB ({darker}/{samples})"
        );

        eprintln!(
            "16-BIT: {}x{} linear, {} distinct levels, max linearity err {:.4}",
            lin.width,
            lin.height,
            distinct.len(),
            max_err
        );

        // The f16 transport writes exactly w*h*4*2 bytes (RGBA half-float).
        let f16 = decode_raw_to_f16(path, 3840, "test").expect("f16 decode");
        let meta = std::fs::metadata(&f16.path).expect("temp file exists");
        assert_eq!(meta.len(), f16.width as u64 * f16.height as u64 * 4 * 2);
        std::fs::remove_file(&f16.path).ok();
    }
}
