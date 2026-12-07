//! タスクトレイのアイコン。
//! NEMU. のウィンドウはタスクバーに出ないので、終わるときはここのメニューから終了する。
//! 操作のデモ（`demo.rs`）と、動きを1つずつ出すデモ（歩く・ジャンプ・しゃがむ）も、ここのメニューから始める。

use std::sync::atomic::{AtomicBool, Ordering};

use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem, Submenu},
    tray::TrayIconBuilder,
    App, AppHandle, Manager,
};

use crate::messages::{send_to_body, BodyCommand, FollowMode, ScrollDirection};

/// 「歩く」を選ぶたびに、左と右へ交互に歩く
static WALK_LEFT: AtomicBool = AtomicBool::new(true);

pub fn setup(app: &App) -> tauri::Result<()> {
    let quit = MenuItem::with_id(app, "quit", "NEMU. を終了", true, None::<&str>)?;
    let demo = MenuItem::with_id(
        app,
        "demo",
        "デモ：Chrome で「明日の天気」を調べる",
        true,
        None::<&str>,
    )?;
    let motions = Submenu::with_items(
        app,
        "動きを見る",
        true,
        &[
            &MenuItem::with_id(app, "motion-walk", "歩く", true, None::<&str>)?,
            &MenuItem::with_id(app, "motion-jump", "ジャンプする", true, None::<&str>)?,
            &MenuItem::with_id(app, "motion-crouch", "しゃがむ", true, None::<&str>)?,
            &MenuItem::with_id(app, "motion-tap", "ポチ（クリック）", true, None::<&str>)?,
            &MenuItem::with_id(app, "motion-scroll", "スクロール", true, None::<&str>)?,
            &MenuItem::with_id(app, "motion-type", "タイピング", true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(
                app,
                "follow-chase",
                "マウスを追いかける",
                true,
                None::<&str>,
            )?,
            &MenuItem::with_id(
                app,
                "follow-become",
                "マウスカーソルになる",
                true,
                None::<&str>,
            )?,
            &MenuItem::with_id(
                app,
                "follow-off",
                "マウスとあそぶのをやめる",
                true,
                None::<&str>,
            )?,
        ],
    )?;
    let menu = Menu::with_items(
        app,
        &[&motions, &demo, &PredefinedMenuItem::separator(app)?, &quit],
    )?;
    let mut tray = TrayIconBuilder::new()
        .tooltip("NEMU.")
        .menu(&menu)
        .show_menu_on_left_click(true)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "demo" => crate::demo::start(app),
            "motion-walk" => walk(app),
            "motion-jump" => send_to_body(app, BodyCommand::Jump { id: None }),
            "motion-crouch" => send_to_body(
                app,
                BodyCommand::Crouch {
                    id: None,
                    seconds: None,
                },
            ),
            "motion-tap" => send_to_body(
                app,
                BodyCommand::Tap {
                    id: None,
                    x: None,
                    y: None,
                },
            ),
            "motion-scroll" => send_to_body(
                app,
                BodyCommand::Scroll {
                    id: None,
                    direction: ScrollDirection::Down,
                    seconds: None,
                },
            ),
            "motion-type" => send_to_body(
                app,
                BodyCommand::TypeText {
                    id: None,
                    text: "明日の天気".into(),
                    x: None,
                    y: None,
                },
            ),
            "follow-chase" => follow(app, FollowMode::Chase),
            "follow-become" => follow(app, FollowMode::Become),
            "follow-off" => follow(app, FollowMode::Off),
            "quit" => app.exit(0),
            _ => {}
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

fn follow(app: &AppHandle, mode: FollowMode) {
    send_to_body(app, BodyCommand::FollowCursor { mode });
}

/// 画面の左の 3 割のところと、右の端の近く（最初に立っている場所）へ、交互に歩く
fn walk(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let (Ok(size), Ok(scale)) = (window.inner_size(), window.scale_factor()) else {
        return;
    };
    let width = f64::from(size.width) / scale;
    let left = WALK_LEFT.fetch_xor(true, Ordering::Relaxed);
    let x = if left { width * 0.3 } else { width - 200.0 };
    send_to_body(
        app,
        BodyCommand::WalkTo {
            id: None,
            x,
            y: 0.0,
        },
    );
}
