//! ネムがいるところ：家（箱庭のウィンドウの中）か、デスクトップか（#337 の 3）。
//! アプリの本体は家のウィンドウ（`settings.rs`）。起動したらネムは家にいて、デスクトップの体（main のウィンドウ）は隠しておく。
//! 出す：家の SD をウィンドウの外へドラッグ・家の「デスクトップに出す」・タスクトレイ。体はドラッグを離したところ（なければ下から）に出る。
//! 戻す：デスクトップのネムを家のウィンドウの上へドラッグ・家の「部屋に戻す」・タスクトレイ。体はボフッとけむりの中に消えてから隠れる。
//! 操作を演じるあいだ（AI に任せる・デモ、`perform.rs`）は体が要るので、家にいたら自分で出てきて、終わったら家に戻る。
//! 変わったら、すべてのウィンドウに `nemu-place` を知らせる（家の絵・タスクトレイの文言を合わせる）

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition};

use crate::messages::{send_to_body, BodyCommand, SampleMotion};

/// ネムが家にいるか（起動したときは家）
static IN_ROOM: AtomicBool = AtomicBool::new(true);
/// 操作を演じるために家から出てきたか（終わったら家に戻す）
static OUT_FOR_WORK: AtomicBool = AtomicBool::new(false);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Place {
    Room,
    Desktop,
}

pub fn current() -> Place {
    if IN_ROOM.load(Ordering::Relaxed) {
        Place::Room
    } else {
        Place::Desktop
    }
}

/// いまネムがいるところ（フロントエンドから呼ぶコマンド）
#[tauri::command]
pub fn nemu_place() -> Place {
    current()
}

/// ネムを出す・戻す（家のウィンドウから呼ぶコマンド）。
/// `screen_x`・`screen_y` は、家の SD をウィンドウの外で離したところ（画面の CSS ピクセル。家のウィンドウの拡大率で物理ピクセルに直す）
#[tauri::command]
pub fn set_nemu_place(
    app: AppHandle,
    window: tauri::WebviewWindow,
    place: Place,
    screen_x: Option<f64>,
    screen_y: Option<f64>,
) {
    let at = match (screen_x, screen_y) {
        (Some(x), Some(y)) => window
            .scale_factor()
            .ok()
            .map(|s| PhysicalPosition::new(x * s, y * s)),
        _ => None,
    };
    OUT_FOR_WORK.store(false, Ordering::Relaxed);
    match place {
        Place::Room => to_room(&app),
        Place::Desktop => to_desktop(&app, at),
    }
}

/// 家に戻す：家のウィンドウを開き、体を隠す。
/// デスクトップにネムが見えていたら、体はボフッとけむりの中に消えてから隠す（`BodyCommand::Leave` → `BodyEvent::Left`。こうのすけ 12/10）
pub fn to_room(app: &AppHandle) {
    let was_out = !IN_ROOM.swap(true, Ordering::Relaxed);
    let shown = app
        .get_webview_window("main")
        .is_some_and(|body| body.is_visible().unwrap_or(false));
    if was_out && shown {
        send_to_body(app, BodyCommand::Leave);
        // 体が答えなくても、けむりが晴れるころには隠す
        let handle = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(LEAVE_TIMEOUT);
            hide_body(&handle);
        });
    } else {
        hide_body(app);
    }
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Err(e) = crate::settings::open_settings(handle).await {
            eprintln!("家のウィンドウを開けなかった: {e}");
        }
    });
    changed(app);
}

/// 体のけむり（`Leave`）が晴れた
pub fn left(app: &AppHandle) {
    hide_body(app);
}

/// `Leave` の返事を待つ長さ（けむりは 0.9 秒）
const LEAVE_TIMEOUT: Duration = Duration::from_millis(1600);

/// 体のウィンドウを隠す。けむりのあいだにまた出されていたら、隠さない
fn hide_body(app: &AppHandle) {
    if !IN_ROOM.load(Ordering::Relaxed) {
        return;
    }
    if let Some(body) = app.get_webview_window("main") {
        if let Err(e) = body.hide() {
            eprintln!("ネムを家に戻せなかった: {e}");
        }
    }
}

/// デスクトップに出す。`at`（画面の物理ピクセル）があればそこに、なければ下から出てくる
pub fn to_desktop(app: &AppHandle, at: Option<PhysicalPosition<f64>>) {
    IN_ROOM.store(false, Ordering::Relaxed);
    if let Some(body) = app.get_webview_window("main") {
        if let Err(e) = body.show() {
            eprintln!("ネムをデスクトップに出せなかった: {e}");
        }
        // 体のウィンドウの中の CSS ピクセルに直す
        let point = at.and_then(|p| {
            let origin = body.inner_position().ok()?;
            let scale = body.scale_factor().ok()?;
            Some((
                (p.x - f64::from(origin.x)) / scale,
                (p.y - f64::from(origin.y)) / scale,
            ))
        });
        match point {
            Some((x, y)) => send_to_body(app, BodyCommand::Appear { x, y }),
            None => send_to_body(
                app,
                BodyCommand::Sample {
                    motion: SampleMotion::Enter,
                },
            ),
        }
    }
    changed(app);
}

/// 体をデスクトップで離したところ（体のウィンドウの CSS ピクセル）が家のウィンドウの上なら、家に戻して true
pub fn dropped(app: &AppHandle, x: f64, y: f64) -> bool {
    let (Some(body), Some(house)) = (
        app.get_webview_window("main"),
        app.get_webview_window("settings"),
    ) else {
        return false;
    };
    let shown = house.is_visible().unwrap_or(false) && !house.is_minimized().unwrap_or(false);
    let (Ok(origin), Ok(scale), Ok(pos), Ok(size)) = (
        body.inner_position(),
        body.scale_factor(),
        house.outer_position(),
        house.outer_size(),
    ) else {
        return false;
    };
    let px = f64::from(origin.x) + x * scale;
    let py = f64::from(origin.y) + y * scale;
    let inside = px >= f64::from(pos.x)
        && py >= f64::from(pos.y)
        && px < f64::from(pos.x) + f64::from(size.width)
        && py < f64::from(pos.y) + f64::from(size.height);
    if !(shown && inside) {
        return false;
    }
    OUT_FOR_WORK.store(false, Ordering::Relaxed);
    to_room(app);
    true
}

/// 操作を演じはじめる前（`perform.rs`）。家にいたら、体が要るので出てくる
pub fn begin_work(app: &AppHandle) {
    if IN_ROOM.load(Ordering::Relaxed) {
        OUT_FOR_WORK.store(true, Ordering::Relaxed);
        to_desktop(app, None);
    }
}

/// 操作を演じ終わったあと。仕事のために出てきていたら、家に戻る
pub fn end_work(app: &AppHandle) {
    if OUT_FOR_WORK.swap(false, Ordering::Relaxed) {
        to_room(app);
    }
}

/// タスクトレイから：家にいれば出す、デスクトップにいれば戻す
pub fn toggle(app: &AppHandle) {
    OUT_FOR_WORK.store(false, Ordering::Relaxed);
    match current() {
        Place::Room => to_desktop(app, None),
        Place::Desktop => to_room(app),
    }
}

fn changed(app: &AppHandle) {
    crate::tray::show_place(app, current());
    if let Err(e) = app.emit("nemu-place", current()) {
        eprintln!("ネムのいるところを知らせられなかった: {e}");
    }
}
