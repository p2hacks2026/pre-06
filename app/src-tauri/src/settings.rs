use std::sync::Mutex;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

static OPENING: Mutex<()> = Mutex::new(());

#[tauri::command]
pub async fn open_settings(app: AppHandle) -> Result<(), String> {
    if crate::tray::is_quitting() {
        return Ok(());
    }

    // ウィンドウの取得と作成を順番に行い、続けて右クリックされても1枚だけ開く。
    let _opening = OPENING.lock().map_err(|error| error.to_string())?;
    if let Some(window) = app.get_webview_window("settings") {
        return window
            .unminimize()
            .and_then(|_| window.set_focus())
            .map_err(|error| error.to_string());
    }

    let window = WebviewWindowBuilder::new(&app, "settings", WebviewUrl::App("settings.html".into()))
        .title("NEMU.")
        .inner_size(420.0, 640.0)
        .min_inner_size(340.0, 300.0)
        .resizable(true)
        .center()
        .icon(
            crate::app_icon::image(&crate::app_icon::current(&app))
                .map_err(|error| error.to_string())?,
        )
        .map_err(|error| error.to_string())?;

    #[cfg(target_os = "windows")]
    let window = window
        .theme(Some(tauri::Theme::Dark))
        .transparent(true)
        .shadow(false);

    window
        .build()
        .map(|window| crate::app_icon::apply_to_window(&window))
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn play_motion(app: AppHandle, motion: &str) -> Result<(), String> {
    if crate::tray::play_motion(&app, motion) {
        Ok(())
    } else {
        Err("動きを再生できませんでした".into())
    }
}

/// 設定画面の「影をつける」から、体の影をつける・消す
#[tauri::command]
pub fn set_shadow(app: AppHandle, on: bool) {
    if !crate::tray::is_quitting() {
        crate::messages::send_to_body(&app, crate::messages::BodyCommand::SetShadow { on });
    }
}
