// The native shell. The UI is the shared web app (Vite build); Rust provides the
// native capabilities — file open/save via the dialog + fs plugins, and fast
// native RAW decode (see `raw`).

mod raw;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![decode_raw])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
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
