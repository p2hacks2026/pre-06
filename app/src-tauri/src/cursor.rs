//! マウスの位置をフロントエンドに送る。
//!
//! Tauri には Electron の `setIgnoreMouseEvents(true, { forward: true })` にあたる機能がない。
//! クリックを下に通しているあいだは WebView にマウスの動きが届かないので、
//! Rust 側で約 60 回/秒 マウスの位置を見て、動いたときだけフロントエンドに送る。
//! フロントエンド（`app/src/click-through.ts`）は、その位置のピクセルが NEMU. かどうかで切り替える。

use std::time::Duration;

use tauri::{Emitter, WebviewWindow};

/// マウスの位置を見る間隔
const INTERVAL: Duration = Duration::from_millis(16);
/// ウィンドウの場所を聞き直す間隔（`INTERVAL` の何回に1回か）。約 1 秒
const FRAME_EVERY: u32 = 60;

/// フロントエンドに送るマウスの位置（ウィンドウの左上からの論理ピクセル）
#[derive(Clone, serde::Serialize)]
struct CursorPayload {
    x: f64,
    y: f64,
    inside: bool,
}

/// ウィンドウの場所（物理ピクセル）と拡大率
#[derive(Clone, Copy)]
struct Frame {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    scale: f64,
}

impl Frame {
    fn of(window: &WebviewWindow) -> Option<Self> {
        let pos = window.inner_position().ok()?;
        let size = window.inner_size().ok()?;
        Some(Self {
            x: f64::from(pos.x),
            y: f64::from(pos.y),
            width: f64::from(size.width),
            height: f64::from(size.height),
            scale: window.scale_factor().ok()?,
        })
    }
}

pub fn watch(window: WebviewWindow) {
    std::thread::spawn(move || {
        let mut frame = None;
        let mut last: Option<(i64, i64)> = None;
        let mut tick: u32 = 0;
        loop {
            std::thread::sleep(INTERVAL);
            // ウィンドウに何かを聞くたびにメインのスレッドを起こすので、毎回聞くのはマウスの位置だけにする。
            // ウィンドウの場所はめったに変わらないので、ときどき聞き直す
            if tick % FRAME_EVERY == 0 {
                frame = Frame::of(&window);
            }
            tick = tick.wrapping_add(1);
            let (Some(f), Ok(cursor)) = (frame, window.cursor_position()) else {
                continue;
            };
            // ここまでは物理ピクセル。拡大率で割って、CSS と同じ論理ピクセルにする
            let lx = cursor.x - f.x;
            let ly = cursor.y - f.y;
            let key = (lx.round() as i64, ly.round() as i64);
            if last == Some(key) {
                continue;
            }
            last = Some(key);
            let payload = CursorPayload {
                x: lx / f.scale,
                y: ly / f.scale,
                inside: lx >= 0.0 && ly >= 0.0 && lx < f.width && ly < f.height,
            };
            if window.emit_to(window.label(), "cursor", payload).is_err() {
                break; // ウィンドウが閉じられた
            }
        }
    });
}
