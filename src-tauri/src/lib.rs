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
        .invoke_handler(tauri::generate_handler![decode_raw, decode_raw_f16, encode_tiff])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

/// Pack a 16-bit RGB buffer (written to `in_path` by the frontend) into a 16-bit
/// TIFF at `out_path`. Reading via a temp file keeps a 100+ MB payload off IPC.
#[tauri::command]
async fn encode_tiff(in_path: String, out_path: String, width: u32, height: u32) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || encode::encode_tiff16_file(&in_path, &out_path, width, height))
        .await
        .map_err(|e| format!("encode task failed: {e}"))?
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
    let decoded = tauri::async_runtime::spawn_blocking(move || raw::decode_raw_to_jpeg(&path, max_edge))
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
