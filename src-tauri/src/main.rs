#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::path::Path;

/// Write the formatted statement exactly as given (CRLF preserved, no BOM).
#[tauri::command]
fn save_text(path: String, contents: String) -> Result<(), String> {
    std::fs::write(&path, contents.as_bytes()).map_err(|e| format!("Could not save file: {e}"))
}

/// Write one file inside a chosen folder. The name must be a plain file name.
#[tauri::command]
fn save_text_in_dir(dir: String, name: String, contents: String) -> Result<(), String> {
    if name.contains('/') || name.contains('\\') || name.contains("..") {
        return Err("Invalid file name".into());
    }
    let target = Path::new(&dir).join(&name);
    std::fs::write(&target, contents.as_bytes()).map_err(|e| format!("Could not save {name}: {e}"))
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![save_text, save_text_in_dir])
        .run(tauri::generate_context!())
        .expect("error while running Statement Formatter");
}
