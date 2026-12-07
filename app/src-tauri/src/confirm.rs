//! 取り消せない操作の前の確認（#164）：AI に任せているとき、送信・購入・削除・投稿のような操作の前だけ、
//! NEMU. が「これ押していい？」と使う人に聞き、OK が出るまで押さない。
//!
//! 取り消せないかどうかは2つで見る：AI が道具（`hand.rs` の click・type_text）の `irreversible` で申告したもの、
//! と、押す先の名前に「送信」「購入」などのことばが入っているもの（AI が申告し忘れても止める）。
//! 聞くときは、NEMU. が「？」の状態になってひとこと言い、チャットのウィンドウを開いて OK／やめる のカードを出す。
//! 待っているあいだに NEMU. をクリックしたり、トレイの「AI を止める」を選んだりしたら、やめる。
//!
//! 「全部任せる（フルアクセスモード）」をオンにすると、聞かずに進む（はじめはオフ）。
//! オンオフはアプリのデータのフォルダの `ai-settings.json` に残す。

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, RecvTimeoutError, Sender};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

use crate::messages::{show_state, AgentState, Emotion};

/// 使う人の返事を待つ長さ。過ぎたら「やめる」
const ANSWER_LIMIT: Duration = Duration::from_secs(180);

/// 名前に入っていたら、取り消せない操作とみなすことば（日本語は部分一致）
const JA_WORDS: [&str; 12] = [
    "送信", "購入", "注文", "削除", "投稿", "支払", "決済", "確定", "申し込", "申込", "退会", "送金",
];
/// 英語は単語で一致（"postal" などを拾わないように）
const EN_WORDS: [&str; 12] = [
    "send", "buy", "purchase", "order", "delete", "remove", "post", "submit", "pay", "checkout", "publish", "tweet",
];

/// 待っている確認（質問と、答えを送る先）
static PENDING: Mutex<Option<(String, Sender<bool>)>> = Mutex::new(None);
/// フルアクセスモード
static FULL_ACCESS: AtomicBool = AtomicBool::new(false);
static LOADED: OnceLock<()> = OnceLock::new();

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiSettings {
    #[serde(default)]
    full_access: bool,
}

/// 名前から見て、取り消せない操作か
pub fn looks_irreversible(name: &str) -> bool {
    let lower = name.to_lowercase();
    if JA_WORDS.iter().any(|w| lower.contains(w)) {
        return true;
    }
    lower
        .split(|c: char| !c.is_ascii_alphanumeric())
        .any(|word| EN_WORDS.contains(&word))
}

/// 確認が要るか（フルアクセスモードなら要らない）
pub fn needed(app: &AppHandle, name: &str, declared: bool) -> bool {
    load(app);
    !FULL_ACCESS.load(Ordering::Relaxed) && (declared || looks_irreversible(name))
}

/// 使う人に聞いて、答えを待つ。OK なら true。`stopped` が true を返したら（AI を止めたら）false
pub fn ask(app: &AppHandle, question: &str, stopped: impl Fn() -> bool) -> bool {
    let (tx, rx) = channel();
    if let Ok(mut pending) = PENDING.lock() {
        *pending = Some((question.to_string(), tx));
    }
    show_state(app, AgentState::Waiting, Some(question));
    crate::perform::say(app, &format!("{question} チャットで教えてね"), Emotion::Surprised);
    // チャットのウィンドウを開いて、OK／やめる のカードを出す
    let opener = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Err(e) = crate::settings::open_settings(opener.clone()).await {
            eprintln!("チャットのウィンドウを開けなかった: {e}");
        }
        let _ = opener.emit_to("settings", "ai-confirm", ());
    });

    let since = Instant::now();
    let ok = loop {
        if stopped() || since.elapsed() > ANSWER_LIMIT {
            break false;
        }
        match rx.recv_timeout(Duration::from_millis(200)) {
            Ok(ok) => break ok,
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => break false,
        }
    };
    if let Ok(mut pending) = PENDING.lock() {
        *pending = None;
    }
    let _ = app.emit_to("settings", "ai-confirm", ());
    show_state(app, AgentState::Working, None);
    ok
}

fn file(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_data_dir().ok().map(|d| d.join("ai-settings.json"))
}

fn load(app: &AppHandle) {
    LOADED.get_or_init(|| {
        let settings: AiSettings = file(app)
            .and_then(|f| std::fs::read_to_string(f).ok())
            .and_then(|t| serde_json::from_str(&t).ok())
            .unwrap_or_default();
        FULL_ACCESS.store(settings.full_access, Ordering::Relaxed);
    });
}

// ---- チャットの画面・設定画面から呼ぶコマンド ----

/// いま待っている確認の質問（なければ None）
#[tauri::command]
pub fn ai_confirm_status() -> Option<String> {
    PENDING.lock().ok().and_then(|p| p.as_ref().map(|(q, _)| q.clone()))
}

/// 確認に答える（OK なら true）
#[tauri::command]
pub fn ai_confirm(ok: bool) {
    if let Ok(mut pending) = PENDING.lock() {
        if let Some((_, tx)) = pending.take() {
            let _ = tx.send(ok);
        }
    }
}

/// AI に任せるときの設定
#[tauri::command]
pub fn ai_settings(app: AppHandle) -> AiSettings {
    load(&app);
    AiSettings {
        full_access: FULL_ACCESS.load(Ordering::Relaxed),
    }
}

/// フルアクセスモードのオンオフ
#[tauri::command]
pub fn set_full_access(app: AppHandle, on: bool) -> Result<(), String> {
    load(&app);
    FULL_ACCESS.store(on, Ordering::Relaxed);
    let path = file(&app).ok_or("設定を残すフォルダが見つからない")?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let text = serde_json::to_string(&AiSettings { full_access: on }).map_err(|e| e.to_string())?;
    std::fs::write(path, text).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::looks_irreversible;

    #[test]
    fn finds_irreversible_names() {
        for name in ["送信する", "今すぐ購入", "注文を確定する", "Delete", "Send message", "Place order", "ポストを投稿"] {
            assert!(looks_irreversible(name), "{name}");
        }
        for name in ["Google 検索", "次へ", "天気予報", "Postal code", "Ordered list", "検索"] {
            assert!(!looks_irreversible(name), "{name}");
        }
    }
}
