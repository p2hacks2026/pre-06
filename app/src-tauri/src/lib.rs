mod ai;
mod app_icon;
mod brain;
mod cdp;
mod chat;
mod chrome;
mod confirm;
mod cursor;
mod demo;
mod glass;
mod hand;
mod memory;
mod messages;
mod perform;
mod preview;
mod routine;
mod screen;
mod settings;
mod shortcut_icon;
mod stage;
mod tray;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // フロントエンドから呼べるコマンド。足すときは build.rs と capabilities/default.json にも足す
        .invoke_handler(tauri::generate_handler![
            brain::body_event,
            stage::stage_info,
            settings::open_settings,
            settings::play_motion,
            settings::set_shadow,
            glass::glass_backdrop,
            app_icon::app_icon,
            app_icon::set_app_icon,
            chat::chat_brains,
            chat::chat_models,
            chat::chat_send,
            chat::chat_status,
            chat::chat_stop,
            chat::chat_forget,
            chat::memory_list,
            chat::memory_forget,
            routine::routine_list,
            routine::routine_save,
            routine::routine_try,
            confirm::ai_confirm_status,
            confirm::ai_confirm,
            confirm::ai_settings,
            confirm::set_full_access,
            confirm::set_blocked_apps,
            confirm::set_background,
            preview::ai_takeover
        ])
        .setup(|app| {
            let window = app
                .get_webview_window("main")
                .expect("tauri.conf.json に main のウィンドウがない");
            // 画面全体を覆うので、まずクリックを下に通す。
            // フロントエンドが読み込めなかったときも、下のアプリを操作できるようにするため
            window.set_ignore_cursor_events(true)?;
            stage::place(&window)?;
            window.show()?;
            cursor::watch(window);
            tray::setup(app)?;
            app_icon::setup(app.handle());
            routine::start(app.handle().clone());
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("Tauri の起動に失敗した");
}
