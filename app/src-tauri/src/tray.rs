//! タスクトレイのアイコン。
//! NEMU. のウィンドウはタスクバーに出ないので、終わるときはここのメニューから終了する。

use tauri::{
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
    App,
};

pub fn setup(app: &App) -> tauri::Result<()> {
    let quit = MenuItem::with_id(app, "quit", "NEMU. を終了", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&quit])?;
    let mut tray = TrayIconBuilder::new()
        .tooltip("NEMU.")
        .menu(&menu)
        .show_menu_on_left_click(true)
        .on_menu_event(|app, event| {
            if event.id.as_ref() == "quit" {
                app.exit(0);
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}
