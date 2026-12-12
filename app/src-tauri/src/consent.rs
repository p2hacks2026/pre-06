//! AI との接続の同意。返事の生成・PC の操作（Claude Code・Codex・Antigravity の CLI）は、
//! 使う人が「同意して接続」を押すまで起動しない。同意はアプリのデータの `consent.json` に残し、設定からいつでも取り消せる。
//! 取り消したら、動いている頭脳と AI の作業を止める。
//!
//! 外へつなぐ AI の入り口は、AI の CLI を起こす `cli::command` の 1 つだけで、ここで `ai_allowed` を見る。
//! ElevenLabs の声（設定の「声」で自分で API キーを入れたときだけ使う）・聞き取りのモデルのダウンロード・同期は、同意の対象にしない（タコ山田、2026-12-12）。
//! ほかの声のサービス（OpenAI・Google・Azure）は同意の対象で、同意するまでつながずに Irodori で読む（`voice::worker_config`）

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

/// 同意の文の版。文言を大きく変えたら上げると、もう一度同意を聞く
pub const VERSION: u32 = 1;

/// 同意しているか（起動したときに `consent.json` から読む）
static AI: AtomicBool = AtomicBool::new(false);

#[cfg(test)]
thread_local! {
    /// テストで、このスレッドだけ同意の有無を決める（ほかのテストは同意済みとして動く）
    static TEST_AI: std::cell::Cell<Option<bool>> = const { std::cell::Cell::new(None) };
}

/// AI に外へつないでよいか
pub fn ai_allowed() -> bool {
    #[cfg(test)]
    {
        TEST_AI.with(|cell| cell.get()).unwrap_or(true)
    }
    #[cfg(not(test))]
    {
        AI.load(Ordering::SeqCst)
    }
}

/// つなぐ前に呼ぶ。同意していなければ、つながずに理由を返す
pub fn require_ai() -> Result<(), String> {
    if ai_allowed() {
        Ok(())
    } else {
        Err(NOT_AGREED.into())
    }
}

/// 同意していないときに、チャットや設定に出す文
pub const NOT_AGREED: &str = "AI との接続にまだ同意していないので、AI にはつないでいません。設定の「AI との接続」で内容を読んで同意すると使えます";

/// 保存する同意の記録
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Record {
    /// 同意した文の版。0 はまだ一度も決めていない（初回のセットアップを出す）
    #[serde(default)]
    pub version: u32,
    /// AI との接続に同意しているか
    #[serde(default)]
    pub ai: bool,
    /// 同意した・取り消した時刻（UNIX 秒）
    #[serde(default)]
    pub at: u64,
}

impl Record {
    /// 今の版の同意があるか
    pub fn agreed(&self) -> bool {
        self.ai && self.version == VERSION
    }
}

fn file(app: &AppHandle) -> Option<PathBuf> {
    Some(app.path().app_data_dir().ok()?.join("consent.json"))
}

fn load(app: &AppHandle) -> Record {
    file(app)
        .and_then(|path| std::fs::read_to_string(path).ok())
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

fn save(app: &AppHandle, record: &Record) -> Result<(), String> {
    let path = file(app).ok_or("アプリのデータのフォルダがない")?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    std::fs::write(&path, serde_json::to_string_pretty(record).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

fn now() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

/// 起動したとき：保存した同意を読む。ほかの起動処理（ルーティン・声）より前に呼ぶ
pub fn init(app: &AppHandle) {
    AI.store(load(app).agreed(), Ordering::SeqCst);
}

/// AI への最後の接続の失敗（どの AI か・理由）。つながったら消える。設定の画面に出す（ElevenLabs の `voice::CLOUD_FAILURE` と同じ形）
static LAST_FAILURE: std::sync::Mutex<Option<Failure>> = std::sync::Mutex::new(None);

/// AI につなげなかった理由
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Failure {
    /// どの AI か（例：Claude Code）
    pub service: String,
    /// 使う人の言葉の理由
    pub reason: String,
}

/// AI につなげなかったとき（チャット・ルーティンの頭脳）。同じ失敗なら知らせ直さない
pub fn connection_failed(app: &AppHandle, service: &str, reason: &str) {
    let failure = Failure { service: service.to_string(), reason: reason.to_string() };
    let changed = {
        let mut last = LAST_FAILURE.lock().unwrap_or_else(|e| e.into_inner());
        let changed = last.as_ref() != Some(&failure);
        *last = Some(failure);
        changed
    };
    if changed {
        let _ = app.emit("consent", consent_get(app.clone()));
    }
}

/// つながったとき：前の失敗を消す
pub fn connected(app: &AppHandle, service: &str) {
    let cleared = {
        let mut last = LAST_FAILURE.lock().unwrap_or_else(|e| e.into_inner());
        let ours = last.as_ref().is_some_and(|f| f.service == service);
        if ours {
            *last = None;
        }
        ours
    };
    if cleared {
        let _ = app.emit("consent", consent_get(app.clone()));
    }
}

/// 設定の画面に返す、同意と Copilot キーの状態
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConsentState {
    /// 初回のセットアップを出すか（まだ一度も決めていない、または同意の文の版が上がった）
    pub needs_setup: bool,
    pub ai: bool,
    /// 同意した・取り消した時刻（UNIX 秒。0 はまだ）
    pub at: u64,
    pub copilot: crate::hear::CopilotState,
    /// AI への最後の接続の失敗。なければ null
    pub last_error: Option<Failure>,
}

#[tauri::command]
pub fn consent_get(app: AppHandle) -> ConsentState {
    let record = load(&app);
    let last_error = LAST_FAILURE.lock().unwrap_or_else(|e| e.into_inner()).clone();
    ConsentState { needs_setup: record.version != VERSION, ai: record.agreed(), at: record.at, copilot: crate::hear::copilot_state(), last_error }
}

/// 初回のセットアップ・設定の画面から：AI との接続の同意を決める（false は取り消し）。
/// `copilot` があれば、Copilot キーの置き換えも一緒に決める
#[tauri::command]
pub fn consent_set(app: AppHandle, ai: bool, copilot: Option<bool>) -> Result<ConsentState, String> {
    save(&app, &Record { version: VERSION, ai, at: now() })?;
    let was = AI.swap(ai, Ordering::SeqCst);
    if was && !ai {
        revoked(&app);
    }
    if was != ai {
        // 同意の対象の声のサービスを、つなぐ・つながないに切りかえる
        crate::voice::refresh(&app);
        let _ = app.emit_to("settings", "voice-cloud", crate::voice::voice_service_get());
    }
    if let Some(on) = copilot {
        crate::hear::copilot_replace_set(&app, on)?;
    }
    let state = consent_get(app.clone());
    let _ = app.emit("consent", state.clone());
    Ok(state)
}

/// 取り消したとき：動いている頭脳（チャット・ルーティン）と AI の作業を止める
fn revoked(app: &AppHandle) {
    crate::chat::shutdown();
    crate::ai::stop();
    // 頭脳が止まるので、読みかけの返事の声も止める
    crate::voice::send(app, crate::voice::VoiceRequest::Stop);
}

#[cfg(test)]
pub fn deny_in_this_thread() {
    TEST_AI.with(|cell| cell.set(Some(false)));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn no_ai_command_starts_without_consent() {
        deny_in_this_thread();
        assert!(!ai_allowed());
        let error = crate::cli::command("claude").expect_err("同意なしでも CLI を起こせてしまう");
        assert_eq!(error, NOT_AGREED);
    }

    #[test]
    fn ai_commands_start_with_consent() {
        TEST_AI.with(|cell| cell.set(Some(true)));
        assert!(crate::cli::command("claude").is_ok());
    }

    #[test]
    fn only_the_current_version_counts_as_agreed() {
        assert!(!Record::default().agreed());
        assert!(!Record { version: VERSION, ai: false, at: 1 }.agreed());
        assert!(!Record { version: VERSION + 1, ai: true, at: 1 }.agreed());
        assert!(Record { version: VERSION, ai: true, at: 1 }.agreed());
        // 前の版の記録（ai しかない）は、まだ決めていない扱い
        let old: Record = serde_json::from_str(r#"{"ai": true}"#).unwrap();
        assert!(!old.agreed());
    }
}
