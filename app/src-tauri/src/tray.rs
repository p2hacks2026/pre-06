//! タスクトレイのアイコン。
//! NEMU. のウィンドウはタスクバーに出ないので、終わるときはここのメニューから終了する。
//! 操作のデモ（`demo.rs`）も、ここのメニューから始める。

use tauri::{
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
    App,
};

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
        .on_menu_event(|app, event| {
            match event.id.as_ref() {
                "demo" => crate::demo::start(app),
                "quit" => app.exit(0),
                _ => {}
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}
