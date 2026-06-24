// The native shell. The UI is the shared web app (Vite build); Rust provides the
// native capabilities — file open/save via the dialog + fs plugins, and fast
// native RAW decode (see `raw`).

mod encode;
mod raw;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![
            decode_raw,
            decode_raw_f16,
            export_tiff_open,
            export_tiff_write_tile,
            export_tiff_finalize
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

// --- Tiled export (Phase 4): the GPU renders tiles, Rust assembles them on disk,
// so a 100 MP result never lives in JS or on the GPU all at once.

/// Create the raster scratch file sized for the final 16-bit RGB image.
#[tauri::command]
async fn export_tiff_open(raw_path: String, width: u32, height: u32) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || encode::export_open(&raw_path, width, height))
        .await
        .map_err(|e| format!("open task failed: {e}"))?
}

/// Scatter one tile (staged at `data_path`) into the raster scratch file.
#[tauri::command]
async fn export_tiff_write_tile(
    raw_path: String,
    data_path: String,
    full_width: u32,
    x0: u32,
    y0: u32,
    tile_w: u32,
    tile_h: u32,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        encode::export_write_tile(&raw_path, &data_path, full_width, x0, y0, tile_w, tile_h)
    })
    .await
    .map_err(|e| format!("write-tile task failed: {e}"))?
}

/// Encode the assembled raster scratch file to a 16-bit TIFF and delete it.
#[tauri::command]
async fn export_tiff_finalize(
    raw_path: String,
    out_path: String,
    width: u32,
    height: u32,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        encode::export_finalize(&raw_path, &out_path, width, height)
    })
    .await
    .map_err(|e| format!("finalize task failed: {e}"))?
}

#[derive(serde::Serialize)]
struct DecodedRawResponse {
    full_width: u32,
    full_height: u32,
    width: u32,
    height: u32,
    /// base64 JPEG; the frontend turns it into a Blob -> ImageBitmap.
    jpeg_base64: String,
}

/// Decode a RAW file natively. `max_edge = 0` decodes full resolution; a positive
/// value returns a downscaled editing proxy (full dimensions are still reported).
#[tauri::command]
async fn decode_raw(path: String, max_edge: u32) -> Result<DecodedRawResponse, String> {
    // Decode off the main thread so the UI stays responsive on big files.
    let decoded =
        tauri::async_runtime::spawn_blocking(move || raw::decode_raw_to_jpeg(&path, max_edge))
            .await
            .map_err(|e| format!("decode task failed: {e}"))??;

    use base64::Engine;
    Ok(DecodedRawResponse {
        full_width: decoded.full_width,
        full_height: decoded.full_height,
        width: decoded.width,
        height: decoded.height,
        jpeg_base64: base64::engine::general_purpose::STANDARD.encode(&decoded.jpeg),
    })
}

#[derive(serde::Serialize)]
struct DecodedF16Response {
    full_width: u32,
    full_height: u32,
    width: u32,
    height: u32,
    /// Path to the raw f16-RGBA temp file; the frontend reads it into an
    /// `RGBA16F` texture, then deletes it. Lossless 16-bit transport.
    temp_path: String,
}

/// Decode a RAW file to 16-bit linear and hand back a temp-file path holding the
/// raw f16 RGBA buffer. `max_edge = 0` = full resolution; positive = editing proxy.
#[tauri::command]
async fn decode_raw_f16(path: String, max_edge: u32) -> Result<DecodedF16Response, String> {
    let decoded = tauri::async_runtime::spawn_blocking(move || {
        let kind = if max_edge > 0 { "proxy" } else { "full" };
        raw::decode_raw_to_f16(&path, max_edge, kind)
    })
    .await
    .map_err(|e| format!("decode task failed: {e}"))??;

    Ok(DecodedF16Response {
        full_width: decoded.full_width,
        full_height: decoded.full_height,
        width: decoded.width,
        height: decoded.height,
        temp_path: decoded.path.to_string_lossy().into_owned(),
    })
}
