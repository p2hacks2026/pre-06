//! タスクトレイのアイコン。
//! NEMU. のウィンドウはタスクバーに出ないので、終わるときはここのメニューから終了する。
//! 操作のデモ（`demo.rs`）も、ここのメニューから始める。

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use tauri::{
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
    App, AppHandle,
};

use crate::messages::{send_to_body, BodyCommand};

static QUITTING: AtomicBool = AtomicBool::new(false);

pub fn is_quitting() -> bool {
    QUITTING.load(Ordering::Relaxed)
}

fn request_quit(app: &AppHandle) {
    if QUITTING.swap(true, Ordering::Relaxed) {
        return;
    }
    send_to_body(app, BodyCommand::Quit);

    // WebView が準備中だったり応答しなかったりしても終了できるようにする。
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(5));
        app.exit(0);
    });
}

pub fn setup(app: &App) -> tauri::Result<()> {
    let quit = MenuItem::with_id(app, "quit", "NEMU. を終了", true, None::<&str>)?;
    let demo = MenuItem::with_id(
        app,
        "demo",
        "デモ：Chrome で「明日の天気」を調べる",
        true,
        None::<&str>,
    )?;
    let menu = Menu::with_items(app, &[&demo, &quit])?;
    let mut tray = TrayIconBuilder::new()
        .tooltip("NEMU.")
        .menu(&menu)
        .show_menu_on_left_click(true)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "demo" if !is_quitting() => crate::demo::start(app),
            "quit" => request_quit(app),
            _ => {}
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}
