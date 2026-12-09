//! よじ上る先（枠のあるもの）を、体（フロントエンド）に渡す。探すのは `screen::find_frames`

use tauri::{AppHandle, WebviewWindow};

/// 枠のあるもの（NEMU. のウィンドウの左上からの CSS ピクセル）
#[derive(Debug, Clone, serde::Serialize)]
pub struct FrameCss {
    pub left: f64,
    pub top: f64,
    pub right: f64,
    pub bottom: f64,
    pub kind: &'static str,
    /// 名前（ボタンの文字・アイコンの名前など。ないときは空）
    pub name: String,
}

/// 画面に見えている、よじ上れそうな枠（デスクトップのアイコン、アプリや Web の中のボタン・アイコン・ラベルなど）。
/// 設定画面の「触らせないアプリ」に入れたアプリの中は見ない
#[tauri::command]
pub async fn find_frames(app: AppHandle, window: WebviewWindow) -> Result<Vec<FrameCss>, String> {
    let pos = window.inner_position().map_err(|e| e.to_string())?;
    let scale = window.scale_factor().map_err(|e| e.to_string())?;
    let blocked = crate::confirm::blocked_apps(&app);
    let own = std::process::id();
    let found = tauri::async_runtime::spawn_blocking(move || crate::screen::find_frames(own, &blocked, scale))
        .await
        .map_err(|e| e.to_string())??;
    let css = |v: i32, origin: i32| f64::from(v - origin) / scale;
    Ok(found
        .into_iter()
        .map(|f| FrameCss {
            left: css(f.left, pos.x),
            top: css(f.top, pos.y),
            right: css(f.right, pos.x),
            bottom: css(f.bottom, pos.y),
            kind: f.kind,
            name: f.name,
        })
        .collect())
}
