//! 舞台：NEMU. のウィンドウをどこにどの大きさで出すか。
//! 決めた理由は `docs/decisions/004-window-shape.md`。

use tauri::{PhysicalPosition, PhysicalSize, WebviewWindow};

/// 環境変数 `NEMU_WINDOW=small` で、試作と同じ小さいウィンドウにする（形を比べるための切り替え）
fn small_window() -> bool {
    std::env::var("NEMU_WINDOW").is_ok_and(|v| v == "small")
}

/// ウィンドウを置く。ふだんはメインのモニターを（下の 1 ピクセルを除いて）覆い、その中で NEMU. を動かす
pub fn place(window: &WebviewWindow) -> tauri::Result<()> {
    let Some(monitor) = window.primary_monitor()? else {
        return Ok(());
    };
    if small_window() {
        // tauri.conf.json の大きさのまま、タスクバーの上の右の端に置く
        let size = window.outer_size()?;
        let area = monitor.work_area();
        window.set_position(PhysicalPosition::new(
            area.position.x + area.size.width as i32 - size.width as i32,
            area.position.y + area.size.height as i32 - size.height as i32,
        ))?;
    } else {
        // モニターをぴったり覆うと、Windows が「全画面のアプリが動いている」と見なして、通知のバナーを出さなくなる。
        // 下の 1 ピクセルだけ空けて、そう見なされないようにする（実測は docs/decisions/004-window-shape.md）
        let size = monitor.size();
        window.set_position(*monitor.position())?;
        window.set_size(PhysicalSize::new(
            size.width,
            size.height.saturating_sub(1),
        ))?;
    }
    Ok(())
}

/// フロントエンドに返す舞台の情報
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StageInfo {
    /// 床（タスクバーの上の端）の高さ。ウィンドウの上からの CSS ピクセル。
    /// 分からないときは `None`（フロントエンドはウィンドウの下の端を床にする）
    floor_y: Option<f64>,
}

/// 床（タスクバーの上の端）の高さ。ウィンドウの上からの CSS ピクセル
pub fn floor_y(window: &WebviewWindow) -> tauri::Result<Option<f64>> {
    let Some(monitor) = window.current_monitor()? else {
        return Ok(None);
    };
    let area = monitor.work_area();
    let bottom = area.position.y + area.size.height as i32;
    let top = window.inner_position()?.y;
    Ok(Some(f64::from(bottom - top) / window.scale_factor()?))
}

/// 舞台の情報を返す（フロントエンドから呼ぶコマンド）
#[tauri::command]
pub fn stage_info(window: WebviewWindow) -> StageInfo {
    StageInfo {
        floor_y: floor_y(&window).unwrap_or(None),
    }
}
