use std::sync::Mutex;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

static OPENING: Mutex<()> = Mutex::new(());

/// NEMU. を右クリックしたとき：チャットのウィンドウが開いていれば閉じ、開いていなければ開く
#[tauri::command]
pub async fn toggle_settings(app: AppHandle) -> Result<(), String> {
    if close_settings(&app) {
        return Ok(());
    }
    open_settings(app).await
}

/// チャットのウィンドウが開いていて（最小化していない）見えていれば閉じて true を返す。
/// NEMU. をクリック・右クリックしたときに使う。最小化しているときは閉じない（右クリックで元に戻す）
pub fn close_settings(app: &AppHandle) -> bool {
    let Some(window) = app.get_webview_window("settings") else { return false };
    let shown = window.is_visible().unwrap_or(false) && !window.is_minimized().unwrap_or(false);
    if !shown {
        return false;
    }
    if let Err(e) = window.close() {
        eprintln!("チャットのウィンドウを閉じられなかった: {e}");
        return false;
    }
    true
}

/// チャットのウィンドウを開いて、ほかのアプリより前に出す（開いていれば前に出すだけ）。AI の確認（`confirm.rs`）からも呼ぶ
pub async fn open_settings(app: AppHandle) -> Result<(), String> {
    if crate::tray::is_quitting() {
        return Ok(());
    }

    // ウィンドウの取得と作成を順番に行い、続けて右クリックされても1枚だけ開く。
    let _opening = OPENING.lock().map_err(|error| error.to_string())?;
    if let Some(window) = app.get_webview_window("settings") {
        window.unminimize().map_err(|error| error.to_string())?;
        crate::front::bring_to_front(&app, &window);
        return Ok(());
    }

    let (width, height) = window_size(&app);
    let window = WebviewWindowBuilder::new(&app, "settings", WebviewUrl::App("settings.html".into()))
        .title("NEMU.")
        // 広いと左にチャット・右に家（箱庭、#383）。せまくすると、チャットだけになる（settings.css の .home）
        .inner_size(width, height)
        .min_inner_size(340.0, 300.0)
        .resizable(true)
        .center()
        .icon(
            crate::app_icon::image(&crate::app_icon::current(&app))
                .map_err(|error| error.to_string())?,
        )
        .map_err(|error| error.to_string())?;

    #[cfg(target_os = "windows")]
    let window = window
        .theme(Some(tauri::Theme::Dark))
        .transparent(true)
        .shadow(false);

    let window = window.build().map_err(|error| error.to_string())?;
    crate::app_icon::apply_to_window(&window);
    // NEMU. の体はフォーカスを取らないので、そのままだとほかのアプリのうしろに開く
    crate::front::bring_to_front(&app, &window);
    Ok(())
}

/// 開くときの大きさ（論理 px）。1620x960 にしたいが、画面に入らなければ、作業できる広さの 92% に縦横の比を保って縮める
fn window_size(app: &AppHandle) -> (f64, f64) {
    const WANT: (f64, f64) = (1620.0, 960.0);
    const FIT: f64 = 0.92;
    let Ok(Some(monitor)) = app.primary_monitor() else {
        return WANT;
    };
    let area = monitor.work_area().size.to_logical::<f64>(monitor.scale_factor());
    let k = (area.width * FIT / WANT.0).min(area.height * FIT / WANT.1).min(1.0);
    (WANT.0 * k, WANT.1 * k)
}

#[tauri::command]
pub fn play_motion(app: AppHandle, motion: &str) -> Result<(), String> {
    if crate::tray::play_motion(&app, motion) {
        Ok(())
    } else {
        Err("動きを再生できませんでした".into())
    }
}

/// 設定画面のデバッグ用の「リアクションのエフェクト」から、体の頭の上にエフェクトを出す
#[tauri::command]
pub fn show_effect(app: AppHandle, kind: String) {
    if !crate::tray::is_quitting() {
        crate::messages::send_to_body(&app, crate::messages::BodyCommand::Effect { kind });
    }
}

/// 設定画面の「影をつける」から、体の影をつける・消す
#[tauri::command]
pub fn set_shadow(app: AppHandle, on: bool) {
    if !crate::tray::is_quitting() {
        crate::messages::send_to_body(&app, crate::messages::BodyCommand::SetShadow { on });
    }
}
