//! LifeAdmin desktop shell.
//!
//! The UI is the same local-first web application used on other platforms.
//! Data lives in the WebView's origin-scoped storage; nothing is sent anywhere.
//! Only native notifications and file dialogs are bridged to the OS.
//! Tauri updater is initialized here; updates are checked manually from the UI.

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .run(tauri::generate_context!())
        .expect("error while starting LifeAdmin");
}
