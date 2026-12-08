//! ani_ポケットにしまう（#123）：ふだんの Chrome でタブやウィンドウを閉じたら、NEMU. がそれをぽんっと小さくして、腰のポーチにしまう。
//! 閉じたことは NEMU. の Chrome 拡張が知らせてくる（`extension.rs`、`app/chrome-extension/background.js`）。

use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde_json::Value;
use tauri::{AppHandle, Manager};

use crate::messages::{send_to_body, BodyCommand};

/// 続けて閉じたときは、この長さのあいだ次の動きを始めない（動きの長さ。`app/src/characters/pocket-pose.ts` の POCKET_TIME）
const GAP: Duration = Duration::from_millis(2200);
/// 紙のタブに書く名前の長さ（文字）
const TITLE_MAX: usize = 40;

static LAST: Mutex<Option<Instant>> = Mutex::new(None);

/// 拡張から「閉じた」が届いた。AI に任せて操作しているあいだは、押す動きを止めないよう、しまわない
pub fn closed(app: &AppHandle, notice: &Value) {
    if crate::ai::is_running() {
        return;
    }
    if let Ok(mut last) = LAST.lock() {
        if last.is_some_and(|t| t.elapsed() < GAP) {
            return;
        }
        *last = Some(Instant::now());
    }
    let title: String = notice["title"].as_str().unwrap_or("").chars().take(TITLE_MAX).collect();
    let rect = rect_of(app, &notice["bounds"]);
    send_to_body(
        app,
        BodyCommand::Pocket {
            id: None,
            x: rect.map(|r| r.0),
            y: rect.map(|r| r.1),
            width: rect.map(|r| r.2),
            height: rect.map(|r| r.3),
            title: Some(title),
            style: None,
        },
    );
}

/// Chrome のウィンドウの場所（画面の CSS ピクセル）を、NEMU. のウィンドウの左上からの CSS ピクセルの、真ん中と大きさにする。
/// 画面ごとに拡大率がちがうと、少しずれる（見積もり）
fn rect_of(app: &AppHandle, bounds: &Value) -> Option<(f64, f64, f64, f64)> {
    let left = bounds["left"].as_f64()?;
    let top = bounds["top"].as_f64()?;
    let width = bounds["width"].as_f64()?;
    let height = bounds["height"].as_f64()?;
    let window = app.get_webview_window("main")?;
    let pos = window.inner_position().ok()?;
    let scale = window.scale_factor().ok()?;
    let x = left - f64::from(pos.x) / scale;
    let y = top - f64::from(pos.y) / scale;
    Some((x + width / 2.0, y + height / 2.0, width, height))
}
