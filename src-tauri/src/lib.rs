// The native shell. The UI is the shared web app (Vite build); Rust provides the
// native capabilities. Today that's file open/save via the dialog + fs plugins;
// fast native RAW decode and full-resolution tiled export will hook in here.

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
