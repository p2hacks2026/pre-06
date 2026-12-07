//! アプリのアイコンを、設定の画面で A〜D から選べるようにする（#135）。
//! 変わるのはタスクトレイと設定のウィンドウのアイコン。インストーラーや exe のアイコンは
//! ビルドで決まるので、いつも C（`icons/` の各サイズ）のまま。
//! 選んだものは、アプリの設定フォルダの `app-icon.txt` に残し、次に起動したときも使う。
//! A〜D のアイコンは仮のもので、あとでデザインを直す予定。直すときは `icons/choices/<id>.svg` を直し、
//! 各サイズ（`icons/choices/<id>.png`、`app/public/app-icons/<id>.png`、C なら `icons/` の各サイズ）を書き出し直す。
//! インストーラーとアンインストーラーのアイコンも `icons/icon.ico`（`tauri.conf.json` の `bundle.windows.nsis`）。

use std::fs;
use std::path::PathBuf;

use tauri::{image::Image, AppHandle, Manager};

/// 何も選んでいないときのアイコン
pub const DEFAULT: &str = "c";

/// 選べるアイコン（id とタスクトレイに出す 32px の絵）。絵の元は `icons/choices/<id>.svg`。
/// 設定の画面に出す絵は `app/public/app-icons/<id>.png`、名前は `app/src/settings.ts` の一覧にある
const CHOICES: [(&str, &[u8]); 4] = [
    ("a", include_bytes!("../icons/choices/a.png")),
    ("b", include_bytes!("../icons/choices/b.png")),
    ("c", include_bytes!("../icons/choices/c.png")),
    ("d", include_bytes!("../icons/choices/d.png")),
];

pub const TRAY_ID: &str = "nemu";

fn saved_path(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_config_dir()
        .ok()
        .map(|dir| dir.join("app-icon.txt"))
}

/// いま選んでいるアイコンの id
pub fn current(app: &AppHandle) -> String {
    saved_path(app)
        .and_then(|path| fs::read_to_string(path).ok())
        .map(|text| text.trim().to_string())
        .filter(|id| CHOICES.iter().any(|(choice, _)| choice == id))
        .unwrap_or_else(|| DEFAULT.to_string())
}

/// id のアイコンの絵。知らない id なら C
pub fn image(id: &str) -> tauri::Result<Image<'static>> {
    let bytes = CHOICES
        .iter()
        .find(|(choice, _)| *choice == id)
        .or_else(|| CHOICES.iter().find(|(choice, _)| *choice == DEFAULT))
        .map(|(_, bytes)| *bytes)
        .expect("CHOICES に DEFAULT がない");
    Image::from_bytes(bytes)
}

/// 開いているタスクトレイと設定のウィンドウに、いまのアイコンを付ける
fn apply(app: &AppHandle, id: &str) -> tauri::Result<()> {
    let icon = image(id)?;
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        tray.set_icon(Some(icon.clone()))?;
    }
    if let Some(window) = app.get_webview_window("settings") {
        window.set_icon(icon)?;
    }
    Ok(())
}

#[tauri::command]
pub fn app_icon(app: AppHandle) -> String {
    current(&app)
}

/// 設定の画面でアイコンを選んだとき
#[tauri::command]
pub fn set_app_icon(app: AppHandle, id: &str) -> Result<(), String> {
    if !CHOICES.iter().any(|(choice, _)| *choice == id) {
        return Err(format!("知らないアイコン：{id}"));
    }
    apply(&app, id).map_err(|error| error.to_string())?;
    let path = saved_path(&app).ok_or("設定フォルダが見つかりません")?;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|error| error.to_string())?;
    }
    fs::write(path, id).map_err(|error| error.to_string())
}
