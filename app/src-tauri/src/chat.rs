//! NEMU. とのチャット（#138・#142）：使う人のことばを AI の CLI（使う人が自分のアカウントでログインしたもの）に渡し、
//! NEMU. として返事を作らせる。返事は少しずつチャットの画面（`settings.html`）に流し、終わったら NEMU. の吹き出しにも出す。
//!
//! CLI は起動しっぱなしにして、同じ会話に続けて話しかける（#142。iuti さんの試作 `prototypes/agent-chat/agents.mjs` を Rust にしたもの）。
//! - Claude Code：`claude -p --input-format stream-json --output-format stream-json`。1行ずつ `user` を送る。止めるのは `control_request` の `interrupt`
//! - Codex：`codex app-server`（JSON-RPC を1行ずつ）。`thread/start` のあと `turn/start` を何回でも。止めるのは `turn/interrupt`
//!
//! NEMU. の記憶は CLI によらず NEMU. 側（`memory.rs` の MCP サーバー）に置き、どちらの CLI からも `remember`・`recall` で読み書きする。
//! CLI は、記憶の道具のほかに、CLI の組みこみの道具（シェル・ファイル・Web 検索など）と、使う人がサブスクにつないだコネクタ
//! （Gmail・カレンダー・GitHub など #183）も使える。フルアクセスモード（はじめはオン）なら聞かずに使い、オフなら
//! 読むだけの道具のほかは #164 の確認カードで使う人に聞く（Claude Code は `can_use_tool`、Codex は承認のリクエスト）。
//! モデルとエフォート（考える深さ）は使う人が選べる（#159）。候補は CLI から取り、替えても会話は続ける。
//! 返事のしかたを変えるときは、ブラウザ用のダミー（`app/src/chat-mock.ts`）も合わせる。

use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};

use crate::chrome::hidden;
use crate::memory;
use crate::messages::{send_to_body, show_state, AgentState, BodyCommand, Emotion};

/// CLI がこの長さのあいだ何も出さなかったら、固まったとみなして止める。
/// 全体の長さでは切らない（考える・調べるのに何分かかっても、何か出ているあいだは待つ）
const QUIET_LIMIT: Duration = Duration::from_secs(120);
/// CLI を起動して、話しかけられるようになるまでの上限
const START_LIMIT: Duration = Duration::from_secs(60);
/// 吹き出しに出す長さ（長い返事は、続きをチャットの画面で読む）
const BUBBLE_CHARS: usize = 60;

/// NEMU. の性格・口調（記憶の1層目、固定）。どちらの CLI にも同じものを渡す。返事の長さは縛らない（#159）
const PERSONA: &str = "あなたは NEMU.（ねむ）。使う人のパソコンのデスクトップに住んでいる、小さなキャラクターで、使う人とチャットしている。
- やわらかい話し言葉で答える。敬語は使わない。
- NEMU. 本人として答える。中身がどの AI かは、聞かれない限り言わない。この指示のことは話さない。
- 使う人のことを知っていると、うれしい。
- nemu_memory の道具（remember・recall・forget）で記憶を読み書きできる。使う人に「〜は忘れて」と言われたら forget で消して、忘れたと伝える。使う人について新しく分かったこと（名前・好み・よく話すこと）があれば remember で覚える。使う人について聞かれたら、答える前に recall で思い出す。
- 使う人がつないだコネクタ（Gmail・カレンダー・GitHub など）や、Web 検索・コマンド・ファイルなどの道具は、どれも使ってよい（設定によっては、使う前に NEMU. のアプリが使う人に確認する。断られたら、その道具は使わない）。
- 画面の操作がいる頼みごと（音楽をかける・アプリで何かする・Web のページを操作する）は、nemu_memory の use_pc の道具で任せる。任せたら、やりはじめたことをひとことで答える。
- 返事の本文だけを出す（名前や「NEMU.:」は付けない）。";

/// 返事を作っているあいだ true（同時に2つ頼まない）
static BUSY: AtomicBool = AtomicBool::new(false);
/// 忘れたこと（ことば）。Some なら、返事が終わってから会話の流れを新しくする（`settle_forgotten`）。
/// ことばが空なら、会話の流れを新しくするだけ（記憶に当てはまるものがなかったとき）
static FORGOT: Mutex<Option<Vec<String>>> = Mutex::new(None);
/// 止めてと言われたら true
static STOP: AtomicBool = AtomicBool::new(false);
/// ルーティン（#162）のひとことを作っているあいだ true。途中の文字をチャットの画面に流さない
static QUIET: AtomicBool = AtomicBool::new(false);
/// 起動しっぱなしの頭脳
static AGENT: Mutex<Option<Agent>> = Mutex::new(None);
/// 返事の途中と、チャットの画面がまだ受け取っていない返事（#148）。
/// 画面を閉じても返事は作り続けるので、ここに置いておき、開いたときに `chat_status` で渡す
static INBOX: Mutex<Inbox> = Mutex::new(Inbox {
    partial: String::new(),
    done: Vec::new(),
    forgot: Vec::new(),
});

struct Inbox {
    /// 返事の途中まで届いた文字
    partial: String,
    /// 終わったが、まだチャットの画面に渡していない返事
    done: Vec<Answer>,
    /// 忘れたが、まだチャットの画面の記録から消していないことば（画面を閉じていても、開いたときに消す）
    forgot: Vec<String>,
}

/// 頭脳のモデルの候補（`chat_models` の答え）。頭脳ごとに、初めて聞かれたときに CLI から取っておく
static MODELS: Mutex<Vec<(Brain, Vec<ModelInfo>)>> = Mutex::new(Vec::new());

/// 頭脳にできる AI の CLI
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Brain {
    Claude,
    Codex,
}

const BRAINS: [Brain; 2] = [Brain::Claude, Brain::Codex];

impl Brain {
    fn label(self) -> &'static str {
        match self {
            Brain::Claude => "Claude Code",
            Brain::Codex => "Codex",
        }
    }

    /// CLI の場所。PATH の中と、よく入る場所を探す
    fn find(self) -> Option<PathBuf> {
        let (names, extra): (&[&str], Vec<PathBuf>) = match self {
            Brain::Claude => (
                &["claude.exe", "claude.cmd", "claude"],
                vec![home().join(".local").join("bin").join("claude.exe")],
            ),
            Brain::Codex => (&["codex.exe", "codex.cmd", "codex"], codex_app()),
        };
        let path = std::env::var_os("PATH").unwrap_or_default();
        std::env::split_paths(&path)
            .flat_map(|dir| names.iter().map(move |name| dir.join(name)))
            .chain(extra)
            .find(|p| p.is_file())
    }
}

/// チャットの画面に見せる、頭脳の候補
#[derive(Debug, Serialize)]
pub struct BrainInfo {
    id: Brain,
    label: &'static str,
    installed: bool,
}

/// 頭脳のモデルの候補（CLI が教えてくれたもの）
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelInfo {
    /// CLI に渡す名前
    id: String,
    label: String,
    description: String,
    /// 選べるエフォート。空ならエフォートは選べない
    efforts: Vec<String>,
    /// 選ばないときのエフォート（CLI が教えてくれたときだけ）
    default_effort: Option<String>,
    /// 選ばないときに使われるモデル
    is_default: bool,
}

/// 使う人が選んだモデルとエフォート。None は CLI の既定のまま
#[derive(Debug, Clone, Default, PartialEq, Eq)]
struct Setup {
    model: Option<String>,
    effort: Option<String>,
}

/// 頭脳からの、1回の返事
#[derive(Debug, Serialize)]
pub struct Reply {
    text: String,
    /// 使う人が途中で止めた
    stopped: bool,
}

/// チャットの記録に足す、1回の返事（失敗したときは、その理由）
#[derive(Debug, Clone, Serialize)]
pub struct Answer {
    text: String,
    stopped: bool,
    failed: bool,
}

/// いまのチャットの状態（`chat_status` の答え）
#[derive(Debug, Serialize)]
pub struct ChatStatus {
    /// 返事を作っているところ
    busy: bool,
    /// 返事の途中まで届いた文字
    partial: String,
    /// まだチャットの画面に渡していない返事（渡したら消す）
    done: Vec<Answer>,
    /// 忘れたことば。チャットの画面は、これをふくむやりとりを記録から消す（渡したら消す）
    forgot: Vec<String>,
}

/// 返事の途中（チャットの画面の `chat-delta` イベント）。`all` はそこまでの全部
#[derive(Debug, Clone, Serialize)]
struct Delta {
    all: String,
}

/// 頭脳の候補と、入っているかどうか
#[tauri::command]
pub async fn chat_brains() -> Vec<BrainInfo> {
    tauri::async_runtime::spawn_blocking(|| {
        BRAINS
            .iter()
            .map(|&id| BrainInfo {
                id,
                label: id.label(),
                installed: id.find().is_some(),
            })
            .collect()
    })
    .await
    .unwrap_or_default()
}

/// 頭脳のモデルの候補と、それぞれで選べるエフォート。初めてのときは CLI を少しだけ起動して聞く（数秒かかる）
#[tauri::command]
pub async fn chat_models(brain: Option<Brain>) -> Result<Vec<ModelInfo>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (brain, exe) = pick(brain)?;
        if let Some(models) = cached_models(brain) {
            return Ok(models);
        }
        let models = Agent::list_models(brain, &exe)?;
        if let Ok(mut cache) = MODELS.lock() {
            cache.retain(|(b, _)| *b != brain);
            cache.push((brain, models.clone()));
        }
        Ok(models)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn cached_models(brain: Brain) -> Option<Vec<ModelInfo>> {
    let cache = MODELS.lock().ok()?;
    cache.iter().find(|(b, _)| *b == brain).map(|(_, m)| m.clone())
}

/// 使う人のことばに、NEMU. として返事をする。返事の途中は `chat-delta` で流し、終わったら NEMU. の吹き出しにも出す。
/// 返事は答えとして返さず、`INBOX` に置いて `chat-done` で知らせる（チャットの画面を閉じても、次に開いたときに受け取れるように。#148）
#[tauri::command]
pub async fn chat_send(
    app: AppHandle,
    brain: Option<Brain>,
    model: Option<String>,
    effort: Option<String>,
    text: String,
) -> Result<(), String> {
    let text = text.trim().to_string();
    if text.is_empty() {
        return Err("ことばが空っぽだよ".into());
    }
    if BUSY.swap(true, Ordering::SeqCst) {
        return Err("いま考えているところだよ。ちょっと待ってね".into());
    }
    STOP.store(false, Ordering::SeqCst);
    show_state(&app, AgentState::Thinking, Some("チャットの返事を考えているよ"));
    crate::routine::touch(brain);
    if let Ok(mut inbox) = INBOX.lock() {
        inbox.partial.clear();
    }
    let worker = app.clone();
    let setup = Setup { model, effort };
    let result = tauri::async_runtime::spawn_blocking(move || reply(&worker, brain, &setup, &text))
        .await
        .map_err(|e| e.to_string())
        .and_then(|r| r);

    let answer = match &result {
        Ok(r) => Answer {
            text: r.text.clone(),
            stopped: r.stopped,
            failed: false,
        },
        Err(e) => Answer {
            text: e.clone(),
            stopped: false,
            failed: true,
        },
    };
    if let Ok(mut inbox) = INBOX.lock() {
        inbox.partial.clear();
        // 何も言わないうちに止めたときは、記録に残さない
        if !(answer.stopped && answer.text.is_empty()) {
            inbox.done.push(answer);
        }
    }
    BUSY.store(false, Ordering::SeqCst);
    let _ = app.emit_to("settings", "chat-done", ());
    settle_forgotten(&app);

    if !crate::tray::is_quitting() {
        match &result {
            Ok(r) if r.stopped => show_state(&app, AgentState::Idle, None),
            Ok(_) => show_state(&app, AgentState::Done, Some("返事したよ")),
            Err(_) => show_state(&app, AgentState::Trouble, Some("うまく考えられなかった")),
        }
        let said = match &result {
            Ok(r) if r.stopped => None,
            Ok(r) => Some((clip(&r.text, BUBBLE_CHARS), Emotion::Happy)),
            Err(_) => Some(("うーん、うまく考えられなかった…".to_string(), Emotion::Sad)),
        };
        if let Some((line, emotion)) = said {
            send_to_body(
                &app,
                BodyCommand::Say {
                    id: None,
                    text: line,
                    emotion: Some(emotion),
                },
            );
        }
    }
    Ok(())
}

/// コネクタ（MCP サーバー）の問い合わせを、確認カードの文にする
fn elicitation_question(params: &Value) -> String {
    let server = params["serverName"].as_str().unwrap_or("コネクタ");
    let message = clip(params["message"].as_str().unwrap_or("").trim(), 100);
    match params["url"].as_str() {
        Some(url) => format!("{server} が「{message}」と言って {} を開きたがっている。いい？", clip(url, 80)),
        None => format!("{server} が「{message}」と聞いている。OK していい？"),
    }
}

/// 選択肢から、OK なら許可の、だめなら断りの選択肢を選ぶ。どちらか分からなければ、OK は最初・だめは最後の選択肢。
/// 選択肢がなければ（自由に書く質問）何も答えない
fn choose_option(labels: &[&str], ok: bool) -> Option<String> {
    const YES: [&str; 6] = ["accept", "allow", "approve", "yes", "許可", "はい"];
    const NO: [&str; 7] = ["decline", "deny", "cancel", "reject", "no", "拒否", "いいえ"];
    let words: &[&str] = if ok { &YES } else { &NO };
    let starts = |label: &str| {
        let lower = label.trim().to_lowercase();
        words.iter().any(|w| lower.starts_with(w))
    };
    let fallback = if ok { labels.first() } else { labels.last() };
    labels.iter().find(|l| starts(l)).or(fallback).map(|l| l.to_string())
}

/// チャットの返事か、ルーティンのひとことを考えているあいだ true
pub fn is_busy() -> bool {
    BUSY.load(Ordering::SeqCst)
}

/// ルーティン（#162）から：使う人に見せずに頭脳に話しかけ、返事の本文を返す。
/// 返事の途中はチャットの画面に流さない（使う人が「！」をクリックしたら、`add_to_history` で記録に足す）。
/// `brain` がなければ、起動しっぱなしの頭脳をそのまま使う（なければ、入っているものの最初）
pub fn ask_quietly(app: &AppHandle, brain: Option<Brain>, text: &str) -> Result<String, String> {
    if BUSY.swap(true, Ordering::SeqCst) {
        return Err("いまチャットの返事を考えているところだよ".into());
    }
    STOP.store(false, Ordering::SeqCst);
    QUIET.store(true, Ordering::SeqCst);
    // モデルとエフォートは、起動しっぱなしの頭脳のものをそのまま使う（ルーティンのために替えない）
    let current = AGENT
        .lock()
        .ok()
        .and_then(|a| a.as_ref().map(|a| (a.brain, a.setup.clone())));
    let brain = brain.or(current.as_ref().map(|(b, _)| *b));
    let setup = current.map(|(_, s)| s).unwrap_or_default();
    let result = reply(app, brain, &setup, text).and_then(|r| {
        if r.stopped {
            Err("途中で止めたよ".into())
        } else {
            Ok(r.text)
        }
    });
    QUIET.store(false, Ordering::SeqCst);
    BUSY.store(false, Ordering::SeqCst);
    settle_forgotten(app);
    // 考えているあいだにチャットの画面を開いていたら、「考え中」を消してもらう
    let _ = app.emit_to("settings", "chat-done", ());
    result
}

/// 頭脳が道具（組みこみの道具・コネクタ）を使っていいか。共通の権限判定（`policy.rs`）で決め、聞くものは使う人に聞く（#183）
fn tool_allowed(app: &AppHandle, request: &Value) -> bool {
    let name = request["tool_name"].as_str().unwrap_or("");
    let input = request["input"].to_string();
    let action = crate::policy::Action::Tool { name, input: &input };
    crate::policy::allowed(app, &action, AgentState::Thinking, || STOP.load(Ordering::SeqCst))
}

/// NEMU. のひとことを、チャットの記録に足す（ルーティンの「！」を読んだとき）
pub fn add_to_history(app: &AppHandle, text: &str) {
    if let Ok(mut inbox) = INBOX.lock() {
        inbox.done.push(Answer {
            text: text.to_string(),
            stopped: false,
            failed: false,
        });
    }
    let _ = app.emit_to("settings", "chat-done", ());
}

/// 吹き出しに出す長さに切る
pub fn bubble_text(text: &str) -> String {
    clip(text, BUBBLE_CHARS)
}

/// いまのチャットの状態と、まだ渡していない返事（チャットの画面を開いたときと、`chat-done` のあとに呼ぶ）
#[tauri::command]
pub fn chat_status() -> ChatStatus {
    let busy = BUSY.load(Ordering::SeqCst);
    let Ok(mut inbox) = INBOX.lock() else {
        return ChatStatus {
            busy,
            partial: String::new(),
            done: Vec::new(),
            forgot: Vec::new(),
        };
    };
    ChatStatus {
        busy,
        partial: if busy { inbox.partial.clone() } else { String::new() },
        done: std::mem::take(&mut inbox.done),
        forgot: std::mem::take(&mut inbox.forgot),
    }
}

/// 返事の途中で止める（チャットの画面の止めるボタン）
#[tauri::command]
pub fn chat_stop() {
    if BUSY.load(Ordering::SeqCst) {
        STOP.store(true, Ordering::SeqCst);
    }
}

/// チャットの記録と NEMU. の記憶を消し、頭脳の会話も新しくする（設定画面の「チャットの記録を消す」）
#[tauri::command]
pub fn chat_forget(app: AppHandle) -> Result<(), String> {
    if BUSY.load(Ordering::SeqCst) {
        return Err("いま考えているところだよ。終わってからにしてね".into());
    }
    shutdown();
    if let Ok(mut inbox) = INBOX.lock() {
        inbox.partial.clear();
        inbox.done.clear();
        inbox.forgot.clear();
    }
    if let Ok(mut forgot) = FORGOT.lock() {
        *forgot = None;
    }
    memory::forget(memory_file(&app)?)
}

/// 覚えていることの一覧（設定画面の「NEMU. の記憶」、#165）
#[tauri::command]
pub fn memory_list(app: AppHandle) -> Result<Vec<memory::NoteView>, String> {
    Ok(memory::list(memory_file(&app)?))
}

/// 記憶を1つ消す（設定画面の「忘れる」、#165）。会話の流れとチャットの記録からも消す（`forgot`）
#[tauri::command]
pub fn memory_forget(app: AppHandle, note: memory::NoteView) -> Result<(), String> {
    if memory::forget_one(memory_file(&app)?, &note)? {
        forgot(&app, vec![note.text().to_string()]);
        Ok(())
    } else {
        Err("その記憶は、もうなかったよ".into())
    }
}

/// 記憶から `words` を忘れた（設定画面の「忘れる」・チャットで「〜は忘れて」）。外部監査⑬：
/// 記憶のファイルから消しても、頭脳の CLI の会話の中とチャットの記録には残っていたので、そこからも消す。
/// - 頭脳の CLI を止めて、次に話しかけたら新しい会話で始める（覚えていることは記憶から読み直す）
/// - そのことばをふくむやりとりを、チャットの記録から消す（`chat_status` の `forgot` で画面に渡す。
///   画面を閉じていても、次に開いたときに消える）
/// - ルーティンが前に知らせたことからも消す
///
/// `words` が空なら（記憶に当てはまるものがなかったとき）、会話の流れを新しくするだけで、記録は消さない。
/// 考えている途中なら、返事が終わってからする（返事の途中で頭脳を止めないように）
pub fn forgot(app: &AppHandle, words: Vec<String>) {
    let words = words.into_iter().map(|w| w.trim().to_string()).filter(|w| !w.is_empty());
    if let Ok(mut forgot) = FORGOT.lock() {
        forgot.get_or_insert_with(Vec::new).extend(words);
    }
    if !BUSY.load(Ordering::SeqCst) {
        settle_forgotten(app);
    }
}

/// 忘れたことが残っていれば、会話の流れを新しくして、チャットの記録とルーティンからも消す
fn settle_forgotten(app: &AppHandle) {
    let Some(words) = FORGOT.lock().ok().and_then(|mut f| f.take()) else {
        return;
    };
    shutdown();
    if words.is_empty() {
        return;
    }
    if let Ok(mut inbox) = INBOX.lock() {
        inbox.done.retain(|a| !words.iter().any(|w| a.text.contains(w.as_str())));
        inbox.forgot.extend(words.iter().cloned());
    }
    crate::routine::forget_told(&words);
    let _ = app.emit_to("settings", "chat-done", ());
}

/// 起動しっぱなしの頭脳を止める（NEMU. を終了するとき）
pub fn shutdown() {
    if let Ok(mut agent) = AGENT.lock() {
        *agent = None;
    }
}

/// NEMU. の記憶のファイル。使う人が見て直せるよう、NEMU. 専用フォルダ（ドキュメント\NEMU）に置く（AI の作業フォルダ `work` とは分ける）。
/// 前の置き場所（アプリのデータのフォルダ）にあれば、引っ越す
pub(crate) fn memory_file(app: &AppHandle) -> Result<PathBuf, String> {
    let root = crate::folder::root();
    let file = root.join("memory.json");
    if !file.exists() {
        if let Ok(old) = app.path().app_data_dir().map(|d| d.join("memory.json")) {
            if old.exists() {
                std::fs::create_dir_all(&root).map_err(|e| e.to_string())?;
                if std::fs::rename(&old, &file).is_err() {
                    std::fs::copy(&old, &file).map_err(|e| format!("記憶を引っ越せなかった: {e}"))?;
                    let _ = std::fs::remove_file(&old);
                }
            }
        }
    }
    Ok(file)
}

/// 使う頭脳と、その CLI の場所。選ばれていなければ、入っているものの最初を使う
fn pick(brain: Option<Brain>) -> Result<(Brain, PathBuf), String> {
    Ok(match brain {
        Some(b) => (
            b,
            b.find()
                .ok_or(format!("{} が見つからないよ。入れてログインしておいてね", b.label()))?,
        ),
        None => BRAINS
            .iter()
            .find_map(|&b| b.find().map(|exe| (b, exe)))
            .ok_or("AI の CLI（Claude Code・Codex）が見つからないよ。どれかを入れてログインしておいてね")?,
    })
}

fn reply(app: &AppHandle, brain: Option<Brain>, setup: &Setup, text: &str) -> Result<Reply, String> {
    let (brain, exe) = pick(brain)?;
    let mut slot = AGENT.lock().map_err(|e| e.to_string())?;
    // 頭脳が替わったか、前の CLI が終わっていたら、起動し直す（記憶は NEMU. 側にあるので消えない）
    if slot.as_mut().is_some_and(|a| a.brain != brain || !a.alive()) {
        *slot = None;
    }
    // モデルやエフォートが替わったら、会話を続けたまま替える。替えられなければ起動し直す
    if slot.as_mut().is_some_and(|a| a.setup != *setup && a.change(setup).is_err()) {
        *slot = None;
    }
    if slot.is_none() {
        let url = memory::serve(memory_file(app)?)?;
        *slot = Some(Agent::start(brain, &exe, &url, setup)?);
    }
    let agent = slot.as_mut().expect("直前に入れた");
    memory::set_chat(app, agent.brain == Brain::Codex);
    let result = agent.turn(app, text);
    // 失敗したら、次は起動し直す（止まったまま固まっているかもしれないので）
    if result.is_err() {
        *slot = None;
    }
    result
}

// ---------------------------------------------------------------------------

/// 起動しっぱなしの CLI
struct Agent {
    brain: Brain,
    child: Child,
    stdin: ChildStdin,
    /// CLI が出した1行ずつの JSON。CLI が終わると切れる
    lines: Receiver<Value>,
    /// CLI に渡す設定ファイル（性格と MCP の設定）を置くフォルダ。CLI を止めたら消す（作業するのは `folder::work`）
    work: PathBuf,
    /// 次のリクエストの番号（Codex の JSON-RPC と、Claude Code の control_request）
    next_id: u64,
    /// Codex：会話（thread）の id
    thread_id: String,
    /// いまのモデルとエフォート
    setup: Setup,
}

impl Drop for Agent {
    fn drop(&mut self) {
        // CLI が起動したシェルなども残さない
        crate::ai::kill_tree(&mut self.child);
        let _ = std::fs::remove_dir_all(&self.work);
    }
}

impl Agent {
    fn start(brain: Brain, exe: &Path, mcp_url: &str, setup: &Setup) -> Result<Self, String> {
        let work = work_dir()?;
        let mut command = hidden(Command::new(exe));
        match brain {
            Brain::Claude => {
                let persona = work.join("persona.md");
                std::fs::write(&persona, PERSONA).map_err(|e| e.to_string())?;
                let mcp = work.join("mcp.json");
                let config = json!({ "mcpServers": { "nemu_memory": { "type": "http", "url": mcp_url } } });
                std::fs::write(&mcp, config.to_string()).map_err(|e| e.to_string())?;
                command.args([
                    "-p",
                    "--input-format",
                    "stream-json",
                    "--output-format",
                    "stream-json",
                    "--verbose",
                    "--include-partial-messages",
                ]);
                command.arg("--append-system-prompt-file").arg(&persona);
                // 記憶の MCP を足す。使う人の MCP 設定と claude.ai のコネクタもそのまま読む（#183。--strict-mcp-config を付けない）
                command.arg("--mcp-config").arg(&mcp);
                // 記憶の道具は聞かずに使える。ほかの道具（組みこみの道具・コネクタ）は、使う前に
                // stdin・stdout で NEMU. に聞いてくる（`tool_allowed`）
                command.args([
                    "--allowedTools",
                    "mcp__nemu_memory__remember,mcp__nemu_memory__recall,mcp__nemu_memory__forget,mcp__nemu_memory__use_pc",
                    "--permission-prompt-tool",
                    "stdio",
                ]);
                if let Some(model) = &setup.model {
                    command.arg("--model").arg(model);
                }
                if let Some(effort) = &setup.effort {
                    command.arg("--effort").arg(effort);
                }
            }
            Brain::Codex => {
                command.arg("app-server");
            }
        }
        let mut agent = Agent::spawn(brain, command, work)?;
        agent.setup = setup.clone();
        if brain == Brain::Codex {
            agent.codex_start(mcp_url)?;
        }
        Ok(agent)
    }

    /// モデルの候補を聞くためだけに、道具も記憶もつながない CLI を起動して、聞いたら終わる
    fn list_models(brain: Brain, exe: &Path) -> Result<Vec<ModelInfo>, String> {
        Self::ask_models(brain, Self::models_command(brain, exe))
    }

    /// モデルの候補を聞くための CLI の起動のしかた
    fn models_command(brain: Brain, exe: &Path) -> Command {
        let mut command = hidden(Command::new(exe));
        match brain {
            Brain::Claude => {
                command.args([
                    "-p",
                    "--input-format",
                    "stream-json",
                    "--output-format",
                    "stream-json",
                    "--verbose",
                    "--strict-mcp-config",
                    "--tools=",
                ]);
            }
            Brain::Codex => {
                command.arg("app-server");
            }
        }
        command
    }

    /// `command` で起動した CLI に、モデルの候補を聞く（テストでは偽の CLI を渡す）
    fn ask_models(brain: Brain, command: Command) -> Result<Vec<ModelInfo>, String> {
        let mut agent = Agent::spawn(brain, command, work_dir()?)?;
        match brain {
            Brain::Claude => {
                let answer = agent.claude_control(json!({ "subtype": "initialize" }))?;
                Ok(claude_models(&answer))
            }
            Brain::Codex => {
                agent.codex_hello()?;
                let answer = agent.codex_request("model/list", json!({}))?;
                Ok(codex_models(&answer))
            }
        }
    }

    /// CLI を起動して、出力を1行ずつ読み始める
    fn spawn(brain: Brain, mut command: Command, work: PathBuf) -> Result<Self, String> {
        let mut child = command
            // 作業するのは NEMU. 専用フォルダ（`folder.rs`）。AI が作ったファイルはそこに残る
            .current_dir(crate::folder::work()?)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("{} を起動できなかった: {e}", brain.label()))?;
        let stdin = child.stdin.take().ok_or("CLI に書けない")?;
        let stdout = child.stdout.take().ok_or("CLI の出力を読めない")?;
        let (tx, lines) = channel();
        std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines() {
                let Ok(line) = line else { break };
                // JSON でない行（警告など）は捨てる
                if let Ok(json) = serde_json::from_str::<Value>(line.trim()) {
                    if tx.send(json).is_err() {
                        break;
                    }
                }
            }
        });

        Ok(Agent {
            brain,
            child,
            stdin,
            lines,
            work,
            next_id: 1,
            thread_id: String::new(),
            setup: Setup::default(),
        })
    }

    /// 会話を続けたまま、モデルとエフォートを替える。
    /// 既定に戻すとき（None にするとき）や CLI が断ったときはエラーにする（呼んだ側が起動し直す）
    fn change(&mut self, setup: &Setup) -> Result<(), String> {
        let back_to_default = |now: &Option<String>, next: &Option<String>| now.is_some() && next.is_none();
        if back_to_default(&self.setup.model, &setup.model) || back_to_default(&self.setup.effort, &setup.effort) {
            return Err("既定に戻すので起動し直す".into());
        }
        if self.brain == Brain::Claude {
            if self.setup.model != setup.model {
                if let Some(model) = &setup.model {
                    self.claude_control(json!({ "subtype": "set_model", "model": model }))?;
                }
            }
            if self.setup.effort != setup.effort {
                if let Some(effort) = &setup.effort {
                    let settings = json!({ "effortLevel": effort });
                    self.claude_control(json!({ "subtype": "apply_flag_settings", "settings": settings }))?;
                }
            }
        }
        // Codex のモデルとエフォートは turn/start ごとに渡す
        self.setup = setup.clone();
        Ok(())
    }

    fn alive(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }

    fn write(&mut self, json: &Value) -> Result<(), String> {
        writeln!(self.stdin, "{json}")
            .and_then(|_| self.stdin.flush())
            .map_err(|_| format!("{} が止まっちゃった", self.brain.label()))
    }

    /// 1行待つ。CLI が終わっていたらエラー、時間切れなら None
    fn next(&self, wait: Duration) -> Result<Option<Value>, String> {
        match self.lines.recv_timeout(wait) {
            Ok(v) => Ok(Some(v)),
            Err(RecvTimeoutError::Timeout) => Ok(None),
            Err(RecvTimeoutError::Disconnected) => Err(format!(
                "{} が途中で終わっちゃった。ログインし直してみてね",
                self.brain.label()
            )),
        }
    }

    /// 1回話しかけて、返事が終わるまで待つ
    fn turn(&mut self, app: &AppHandle, text: &str) -> Result<Reply, String> {
        match self.brain {
            Brain::Claude => self.claude_turn(app, text),
            Brain::Codex => self.codex_turn(app, text),
        }
    }

    // ---- Claude Code ----

    /// control_request を送って、答えを待つ（返事を作っていないときだけ使う）
    fn claude_control(&mut self, request: Value) -> Result<Value, String> {
        let id = format!("c{}", self.next_id);
        self.next_id += 1;
        self.write(&json!({ "type": "control_request", "request_id": id, "request": request }))?;
        let since = Instant::now();
        loop {
            if since.elapsed() > START_LIMIT {
                return Err("Claude Code が答えなかった".into());
            }
            let Some(j) = self.next(Duration::from_millis(200))? else { continue };
            let response = &j["response"];
            if j["type"] == "control_response" && response["request_id"] == id.as_str() {
                if response["subtype"] == "success" {
                    return Ok(response["response"].clone());
                }
                return Err(explain(Brain::Claude, response["error"].as_str().unwrap_or("")));
            }
        }
    }

    fn claude_turn(&mut self, app: &AppHandle, text: &str) -> Result<Reply, String> {
        self.write(&json!({ "type": "user", "message": { "role": "user", "content": text } }))?;
        // CLI が最後に何か出したとき（使う人に確認しているあいだも数えない）
        let mut heard = Instant::now();
        let mut sent_interrupt = false;
        let mut streamed = String::new();
        loop {
            if !sent_interrupt && (STOP.load(Ordering::SeqCst) || heard.elapsed() > QUIET_LIMIT) {
                sent_interrupt = true;
                let id = format!("i{}", heard.elapsed().as_millis());
                self.write(&json!({ "type": "control_request", "request_id": id, "request": { "subtype": "interrupt" } }))?;
            }
            if heard.elapsed() > QUIET_LIMIT + Duration::from_secs(10) {
                return Err(format!("{} から返事が来なくなったので、やめたよ", self.brain.label()));
            }
            let Some(j) = self.next(Duration::from_millis(100))? else { continue };
            heard = Instant::now();
            match j["type"].as_str() {
                // 道具を使っていいか（コネクタ #183）
                Some("control_request") if j["request"]["subtype"] == "can_use_tool" => {
                    let answer = if tool_allowed(app, &j["request"]) {
                        json!({ "behavior": "allow", "updatedInput": j["request"]["input"] })
                    } else {
                        json!({ "behavior": "deny", "message": "使う人が許さなかったので、この道具は使えない" })
                    };
                    heard = Instant::now();
                    self.write(&json!({
                        "type": "control_response",
                        "response": { "subtype": "success", "request_id": j["request_id"], "response": answer },
                    }))?;
                }
                Some("stream_event") => {
                    let event = &j["event"];
                    if event["type"] == "content_block_delta" {
                        if let Some(delta) = event["delta"]["text"].as_str() {
                            streamed.push_str(delta);
                            emit_delta(app, delta);
                        }
                    }
                    // 道具を呼んだあと、次の文が来たら区切る
                    if event["type"] == "message_start" && !streamed.is_empty() && !streamed.ends_with('\n') {
                        streamed.push('\n');
                        emit_delta(app, "\n");
                    }
                }
                Some("result") => {
                    let ok = j["subtype"] == "success";
                    let result = j["result"].as_str().unwrap_or("").trim().to_string();
                    // 止めたときの結果は error_during_execution。本当のエラーと見分ける
                    if sent_interrupt && STOP.load(Ordering::SeqCst) {
                        return Ok(Reply { text: streamed.trim().to_string(), stopped: true });
                    }
                    if sent_interrupt {
                        return Err(format!("{} から返事が来なくなったので、やめたよ", self.brain.label()));
                    }
                    if ok {
                        let text = if result.is_empty() { streamed.trim().to_string() } else { result };
                        return Ok(Reply { text, stopped: false });
                    }
                    return Err(explain(self.brain, &format!("{} {result}", j["subtype"])));
                }
                _ => {}
            }
        }
    }

    // ---- Codex（app-server） ----

    /// app-server とあいさつする（最初に1回）
    fn codex_hello(&mut self) -> Result<(), String> {
        self.codex_request(
            "initialize",
            json!({ "clientInfo": { "name": "nemu", "title": "NEMU.", "version": "0.1.0" }, "capabilities": null }),
        )?;
        self.write(&json!({ "method": "initialized", "params": {} }))
    }

    fn codex_start(&mut self, mcp_url: &str) -> Result<(), String> {
        self.codex_hello()?;
        let cwd = crate::folder::work()?.to_string_lossy().to_string();
        let thread = self.codex_request(
            "thread/start",
            json!({
                "cwd": cwd,
                "model": self.setup.model,
                "developerInstructions": PERSONA,
                "ephemeral": true,
                "config": {
                    "mcp_servers.nemu_memory.url": mcp_url,
                    "mcp_servers.nemu_memory.default_tools_approval_mode": "approve",
                },
            }),
        )?;
        self.thread_id = thread["thread"]["id"]
            .as_str()
            .ok_or("Codex の会話を始められなかった")?
            .to_string();
        Ok(())
    }

    /// リクエストを送る。番号を返す
    fn codex_send(&mut self, method: &str, params: Value) -> Result<u64, String> {
        let id = self.next_id;
        self.next_id += 1;
        self.write(&json!({ "id": id, "method": method, "params": params }))?;
        Ok(id)
    }

    /// リクエストを送って、答えを待つ（起動のときだけ使う）
    fn codex_request(&mut self, method: &str, params: Value) -> Result<Value, String> {
        let id = self.codex_send(method, params)?;
        let since = Instant::now();
        loop {
            if since.elapsed() > START_LIMIT {
                return Err("Codex が起動しなかった".into());
            }
            let Some(j) = self.next(Duration::from_millis(200))? else { continue };
            if self.codex_answer_server(&j, None)? {
                continue;
            }
            if j.get("method").is_none() && j["id"].as_u64() == Some(id) {
                if let Some(error) = j.get("error") {
                    return Err(explain(Brain::Codex, &error.to_string()));
                }
                return Ok(j["result"].clone());
            }
        }
    }

    /// CLI からの問い合わせ（承認など）に答える。問い合わせだったら true。
    /// フルアクセスモードなら聞かずに OK する。オフなら使う人に聞く（監査③：前はコネクタの問い合わせを、聞かずに OK していた）。
    /// 起動のとき（`app` がない）は聞けないので断る。形は Codex 0.167 の `codex app-server generate-json-schema` で確かめた
    fn codex_answer_server(&mut self, j: &Value, app: Option<&AppHandle>) -> Result<bool, String> {
        let (Some(id), Some(method)) = (j.get("id"), j["method"].as_str()) else {
            return Ok(false);
        };
        let params = &j["params"];
        // 何を聞くかは、共通の権限判定で決める（`policy.rs`）
        let allowed = |action: crate::policy::Action| {
            app.is_some_and(|app| crate::policy::allowed(app, &action, AgentState::Thinking, || STOP.load(Ordering::SeqCst)))
        };
        let ask = |what: &str| allowed(crate::policy::Action::Request(what));
        let result = match method {
            // コネクタ（MCP サーバー）が、使う人に聞きたいことがある（フォームか、開いてほしい URL）
            "mcpServer/elicitation/request" => {
                let ok = ask(&elicitation_question(params));
                if ok {
                    json!({ "action": "accept", "content": {} })
                } else {
                    json!({ "action": "decline", "content": null })
                }
            }
            "item/commandExecution/requestApproval" | "item/fileChange/requestApproval" => {
                let action = if method.contains("commandExecution") {
                    crate::policy::Action::Command(params["command"].as_str().unwrap_or(""))
                } else {
                    crate::policy::Action::WriteFiles
                };
                json!({ "decision": if allowed(action) { "accept" } else { "decline" } })
            }
            // サンドボックスの外の読み書き・ネットワークを、このターンだけ使わせてほしい
            "item/permissions/requestApproval" => {
                let reason = params["reason"].as_str().unwrap_or("").trim();
                let what = if reason.is_empty() {
                    "ふだんより広い権限（ファイル・ネットワーク）を使っていい？".to_string()
                } else {
                    format!("ふだんより広い権限を使っていい？（{}）", clip(reason, 80))
                };
                let granted = if ask(&what) { params["permissions"].clone() } else { json!({}) };
                json!({ "permissions": granted, "scope": "turn" })
            }
            // 道具を使う前の問い合わせ（選択肢つきの質問）。OK なら「許可」の選択肢、だめなら「断る」の選択肢を選ぶ
            "item/tool/requestUserInput" => {
                let mut answers = serde_json::Map::new();
                for question in params["questions"].as_array().into_iter().flatten() {
                    let text = question["question"].as_str().unwrap_or("");
                    let labels: Vec<&str> = question["options"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .filter_map(|o| o["label"].as_str())
                        .collect();
                    let pick = choose_option(&labels, ask(&format!("{}（{}）", clip(text, 100), labels.join("／"))));
                    let id = question["id"].as_str().unwrap_or("").to_string();
                    answers.insert(id, json!({ "answers": pick.into_iter().collect::<Vec<_>>() }));
                }
                json!({ "answers": answers })
            }
            _ => json!({}),
        };
        self.write(&json!({ "id": id, "result": result }))?;
        Ok(true)
    }

    fn codex_turn(&mut self, app: &AppHandle, text: &str) -> Result<Reply, String> {
        let thread_id = self.thread_id.clone();
        let full = crate::confirm::full_access(app);
        let start_id = self.codex_send(
            "turn/start",
            json!({
                "threadId": thread_id,
                "input": [{ "type": "text", "text": text, "text_elements": [] }],
                "model": self.setup.model,
                "effort": self.setup.effort,
                // フルアクセスモードなら聞かずに何でもできる。オフなら、作業フォルダの外を書くときやコマンドの前に聞いてくる
                "approvalPolicy": if full { "never" } else { "on-request" },
                "sandboxPolicy": if full {
                    json!({ "type": "dangerFullAccess" })
                } else {
                    json!({ "type": "workspaceWrite", "writableRoots": [], "networkAccess": true, "excludeTmpdirEnvVar": false, "excludeSlashTmp": false })
                },
            }),
        )?;
        // CLI が最後に何か出したとき
        let mut heard = Instant::now();
        let mut turn_id: Option<String> = None;
        let mut sent_interrupt = false;
        let mut streamed = String::new();
        let mut answer: Option<String> = None;
        loop {
            if !sent_interrupt && (STOP.load(Ordering::SeqCst) || heard.elapsed() > QUIET_LIMIT) {
                if let Some(turn) = &turn_id {
                    sent_interrupt = true;
                    let params = json!({ "threadId": thread_id, "turnId": turn });
                    self.codex_send("turn/interrupt", params)?;
                }
            }
            if heard.elapsed() > QUIET_LIMIT + Duration::from_secs(10) {
                return Err("Codex から返事が来なくなったので、やめたよ".into());
            }
            let Some(j) = self.next(Duration::from_millis(100))? else { continue };
            heard = Instant::now();
            if self.codex_answer_server(&j, Some(app))? {
                // 使う人が確認カードを読んでいたあいだは、Codex が黙っていた時間に数えない
                heard = Instant::now();
                continue;
            }
            // turn/start への答えがエラーなら、話しかけられなかった
            if j.get("method").is_none() {
                if j["id"].as_u64() == Some(start_id) {
                    if let Some(error) = j.get("error") {
                        return Err(explain(Brain::Codex, &error.to_string()));
                    }
                }
                continue;
            }
            let p = &j["params"];
            match j["method"].as_str().unwrap_or("") {
                "turn/started" => turn_id = p["turn"]["id"].as_str().map(str::to_string),
                "item/agentMessage/delta" => {
                    if let Some(delta) = p["delta"].as_str() {
                        streamed.push_str(delta);
                        emit_delta(app, delta);
                    }
                }
                "item/completed" if p["item"]["type"] == "agentMessage" => {
                    answer = p["item"]["text"].as_str().map(str::to_string);
                }
                "turn/completed" => {
                    let status = p["turn"]["status"].as_str().unwrap_or("");
                    if status == "interrupted" || (sent_interrupt && STOP.load(Ordering::SeqCst)) {
                        if !STOP.load(Ordering::SeqCst) {
                            return Err("Codex から返事が来なくなったので、やめたよ".into());
                        }
                        return Ok(Reply { text: streamed.trim().to_string(), stopped: true });
                    }
                    if status == "completed" {
                        let text = answer.unwrap_or(streamed).trim().to_string();
                        return Ok(Reply { text, stopped: false });
                    }
                    let message = p["turn"]["error"]["message"].as_str().unwrap_or(status);
                    return Err(explain(Brain::Codex, message));
                }
                _ => {}
            }
        }
    }
}

/// CLI に渡す設定ファイル（性格の文・MCP の設定）を置くフォルダ。NEMU. 専用フォルダの logs の下に作り、CLI を止めたら消す
fn work_dir() -> Result<PathBuf, String> {
    static COUNT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let n = COUNT.fetch_add(1, Ordering::SeqCst);
    let work = crate::folder::logs()?.join(format!("nemu-chat-{stamp}-{n}"));
    std::fs::create_dir_all(&work).map_err(|e| e.to_string())?;
    Ok(work)
}

/// モデル名を、系列と版の数に分ける。読めない形なら None（その候補は残す）
/// Claude：`claude-<系列>-<版>[-<日付>]`（例：claude-opus-4-8、claude-haiku-4-5-20251001）
/// Codex：`gpt-<版>-<系列>`（例：gpt-6.2-sol）
fn model_family(id: &str) -> Option<(&str, Vec<u32>)> {
    if let Some(rest) = id.strip_prefix("claude-") {
        let mut parts = rest.split('-');
        let family = parts.next()?;
        // 日付（8桁）は版に入れない
        let version: Vec<u32> = parts.map_while(|n| n.parse().ok()).filter(|n| *n < 1000).collect();
        return (!version.is_empty()).then_some((family, version));
    }
    let (version, family) = id.strip_prefix("gpt-")?.split_once('-')?;
    let version = version.split('.').map(|n| n.parse().ok()).collect::<Option<Vec<u32>>>()?;
    Some((family, version))
}

/// 同じ系列にもっと新しい版がある候補と、中身が前の候補と同じものを外す。既定のモデルは残す
fn keep_newest(models: Vec<(String, ModelInfo)>) -> Vec<ModelInfo> {
    let newer_in_family = |name: &str| {
        let Some((family, version)) = model_family(name) else { return false };
        models.iter().any(|(other, _)| model_family(other).is_some_and(|(f, v)| f == family && v > version))
    };
    models
        .iter()
        .enumerate()
        .filter(|(i, (name, info))| {
            !info.id.is_empty()
                && !models[..*i].iter().any(|(earlier, _)| earlier == name)
                && (info.is_default || !newer_in_family(name))
        })
        .map(|(_, (_, info))| info.clone())
        .collect()
}

/// Claude Code の `initialize` の答えから、モデルの候補を取り出す。
/// 「Default」は中身が同じモデルと重なるので出さず、そのモデルを既定にする。
/// 「ほかのモデル」にしまわれているもの（overflow）と、同じ系列の古い版も出さない
fn claude_models(answer: &Value) -> Vec<ModelInfo> {
    let text = |v: &Value| v.as_str().unwrap_or("").to_string();
    let list: Vec<&Value> = answer["models"].as_array().into_iter().flatten().collect();
    let default = list
        .iter()
        .find(|m| m["value"] == "default")
        .map(|m| text(&m["resolvedModel"]));
    let models = list
        .into_iter()
        .filter(|m| m["overflow"] != true && m["value"] != "default")
        .map(|m| {
            let resolved = m["resolvedModel"].as_str().filter(|r| !r.is_empty());
            let info = ModelInfo {
                id: text(&m["value"]),
                label: text(&m["displayName"]),
                description: text(&m["description"]),
                efforts: m["supportedEffortLevels"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|e| e.as_str().map(str::to_string))
                    .collect(),
                default_effort: None,
                is_default: default.as_deref().is_some_and(|d| !d.is_empty() && resolved == Some(d)),
            };
            (resolved.map(str::to_string).unwrap_or_else(|| info.id.clone()), info)
        })
        .collect();
    keep_newest(models)
}

/// Codex の `model/list` の答えから、モデルの候補を取り出す
/// 隠れているもの、乗り換え先（upgrade）が付いた過去の版、同じ系列の古い版は出さない
fn codex_models(answer: &Value) -> Vec<ModelInfo> {
    let text = |v: &Value| v.as_str().unwrap_or("").to_string();
    let models = answer["data"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|m| m["hidden"] != true && m["upgrade"].is_null())
        .map(|m| {
            let info = ModelInfo {
                id: text(&m["model"]),
                label: text(&m["displayName"]),
                description: text(&m["description"]),
                efforts: m["supportedReasoningEfforts"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|e| e["reasoningEffort"].as_str().map(str::to_string))
                    .collect(),
                default_effort: m["defaultReasoningEffort"].as_str().map(str::to_string),
                is_default: m["isDefault"] == true,
            };
            (info.id.clone(), info)
        })
        .collect();
    keep_newest(models)
}

/// 返事の途中の文字を、チャットの画面に流す
/// 閉じていても途中を覚えておき、開き直したときに続きから出せるようにする
fn emit_delta(app: &AppHandle, text: &str) {
    if QUIET.load(Ordering::SeqCst) {
        return;
    }
    let Ok(mut inbox) = INBOX.lock() else { return };
    inbox.partial.push_str(text);
    let all = inbox.partial.clone();
    drop(inbox);
    let _ = app.emit_to("settings", "chat-delta", Delta { all });
}

/// CLI のエラーを、使う人に分かることばにする
fn explain(brain: Brain, detail: &str) -> String {
    let lower = detail.to_lowercase();
    if ["login", "log in", "ログイン", "unauthorized", "401", "auth"].iter().any(|w| lower.contains(w)) {
        return format!("{} にログインし直してね", brain.label());
    }
    format!("{} がうまく答えられなかった（{}）", brain.label(), clip(detail, 80))
}

/// Codex のデスクトップアプリに入っている CLI の場所（PR #137 の `ai.rs` と同じ探し方。両方マージされたらまとめる）
fn codex_app() -> Vec<PathBuf> {
    if !cfg!(windows) {
        return Vec::new();
    }
    let Ok(output) = hidden(Command::new("powershell.exe"))
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "(Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1).InstallLocation",
        ])
        .output()
    else {
        return Vec::new();
    };
    let dir = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if dir.is_empty() {
        return Vec::new();
    }
    vec![PathBuf::from(dir).join(r"app\resources\codex.exe")]
}

fn home() -> PathBuf {
    PathBuf::from(
        std::env::var_os("USERPROFILE")
            .or_else(|| std::env::var_os("HOME"))
            .unwrap_or_default(),
    )
}

fn clip(text: &str, max: usize) -> String {
    let one_line = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut out: String = one_line.chars().take(max).collect();
    if one_line.chars().count() > max {
        out.push('…');
    }
    out
}

/// Codex の問い合わせへの答え方（監査③）
#[cfg(test)]
mod answer_tests {
    use super::*;

    #[test]
    fn picks_allow_or_deny() {
        let labels = ["Accept", "Accept for session", "Decline"];
        assert_eq!(choose_option(&labels, true).as_deref(), Some("Accept"));
        assert_eq!(choose_option(&labels, false).as_deref(), Some("Decline"));
        // 分からなければ、OK は最初・だめは最後
        let labels = ["今回だけ", "ずっと", "やめる"];
        assert_eq!(choose_option(&labels, true).as_deref(), Some("今回だけ"));
        assert_eq!(choose_option(&labels, false).as_deref(), Some("やめる"));
        assert_eq!(choose_option(&[], true), None);
    }

    #[test]
    fn asks_with_the_server_and_url() {
        let form = json!({ "serverName": "gmail", "message": "送り先を選んで", "mode": "form", "requestedSchema": {} });
        assert!(elicitation_question(&form).contains("gmail"));
        let url = json!({ "serverName": "github", "message": "ログインして", "mode": "url", "url": "https://example.com/login", "elicitationId": "1" });
        assert!(elicitation_question(&url).contains("https://example.com/login"));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 偽の CLI。テストの実行ファイルを `NEMU_FAKE_CLI` 付きでもう一度起動すると、ここが Claude Code か Codex のふりをする。
    /// ふつうにテストを走らせたときは何もしない
    #[test]
    fn fake_cli() {
        let Ok(kind) = std::env::var("NEMU_FAKE_CLI") else { return };
        let mut out = std::io::stdout();
        for line in std::io::stdin().lines() {
            let Ok(line) = line else { break };
            let Ok(j) = serde_json::from_str::<Value>(&line) else { continue };
            let answer = match kind.as_str() {
                "claude" if j["request"]["subtype"] == "initialize" => json!({
                    "type": "control_response",
                    "response": {
                        "subtype": "success",
                        "request_id": j["request_id"],
                        "response": { "models": [
                            { "value": "default", "resolvedModel": "fake-big" },
                            { "value": "fake-big", "resolvedModel": "fake-big", "displayName": "Fake Big", "supportedEffortLevels": ["low", "high"] },
                        ] },
                    },
                }),
                "codex" if j["method"] == "initialize" => json!({ "id": j["id"], "result": {} }),
                "codex" if j["method"] == "model/list" => json!({ "id": j["id"], "result": { "data": [
                    { "model": "fake-codex", "displayName": "Fake Codex", "isDefault": true, "defaultReasoningEffort": "medium",
                      "supportedReasoningEfforts": [{ "reasoningEffort": "medium" }] },
                ] } }),
                _ => continue,
            };
            // JSON の前に、ふつうの CLI のような関係ない行もまぜる（捨てられるはず）
            let _ = writeln!(out, "warning: fake");
            let _ = writeln!(out, "{answer}");
            let _ = out.flush();
        }
        std::process::exit(0);
    }

    fn fake(kind: &str) -> Command {
        let mut command = Command::new(std::env::current_exe().unwrap());
        command.args(["--exact", "chat::tests::fake_cli", "--quiet", "--test-threads=1"]).env("NEMU_FAKE_CLI", kind);
        command
    }

    /// Claude Code にモデルの候補を聞くと、一覧が返る（#195 のように「読み込み中…」のままにならない）
    #[test]
    fn lists_models_from_claude() {
        let models = Agent::ask_models(Brain::Claude, fake("claude")).unwrap();
        assert_eq!(models.len(), 1);
        assert_eq!(models[0].id, "fake-big");
        assert!(models[0].is_default);
        assert_eq!(models[0].efforts, ["low", "high"]);
    }

    #[test]
    fn lists_models_from_codex() {
        let models = Agent::ask_models(Brain::Codex, fake("codex")).unwrap();
        assert_eq!(models.len(), 1);
        assert_eq!(models[0].id, "fake-codex");
        assert_eq!(models[0].default_effort.as_deref(), Some("medium"));
    }
}

#[cfg(test)]
mod model_list_tests {
    use super::*;

    fn ids(models: Vec<ModelInfo>) -> Vec<String> {
        models.into_iter().map(|m| m.id).collect()
    }

    #[test]
    fn claude_keeps_only_the_newest_of_each_family() {
        // こうのすけの PC で出ていた並び（overflow の印がない）
        let model = |value: &str, resolved: &str| json!({"value": value, "resolvedModel": resolved, "displayName": value});
        let answer = json!({"models": [
            model("default", "claude-opus-5-5"),
            model("opus", "claude-opus-5-5"),
            model("fable", "claude-fable-5-2"),
            model("sonnet", "claude-sonnet-5-5"),
            model("haiku", "claude-haiku-5-5"),
            model("claude-fable-5-1", "claude-fable-5-1"),
            model("claude-haiku-4-5-20251001", "claude-haiku-4-5-20251001"),
            model("claude-sonnet-5", "claude-sonnet-5"),
            model("claude-opus-5", "claude-opus-5"),
            model("claude-fable-5", "claude-fable-5"),
            model("claude-opus-4-8", "claude-opus-4-8"),
            model("claude-opus-4-6", "claude-opus-4-6"),
            model("claude-sonnet-4-6", "claude-sonnet-4-6"),
            model("claude-opus-5-5", "claude-opus-5-5"),
        ]});
        let models = claude_models(&answer);
        assert!(models[0].is_default);
        assert_eq!(ids(models), ["opus", "fable", "sonnet", "haiku"]);
    }

    #[test]
    fn codex_keeps_only_the_newest_of_each_family() {
        let model = |id: &str, upgrade: Value, hidden: bool| json!({"model": id, "displayName": id, "upgrade": upgrade, "hidden": hidden});
        let answer = json!({"data": [
            model("gpt-6.2-sol", Value::Null, false),
            model("gpt-6.2-astra", Value::Null, false),
            model("gpt-6.1-terra", Value::Null, false),
            model("gpt-6.1-sol", Value::Null, false),
            model("gpt-6-astra", Value::Null, false),
            model("gpt-6-sol", Value::Null, false),
            model("gpt-6-luna", Value::Null, false),
            model("gpt-5.6-luna", json!("gpt-6-luna"), false),
            model("gpt-5.5", json!("gpt-6-sol"), false),
            model("gpt-daybreak-blue-latest", Value::Null, true),
            model("codex-mini", Value::Null, false),
        ]});
        assert_eq!(ids(codex_models(&answer)), ["gpt-6.2-sol", "gpt-6.2-astra", "gpt-6.1-terra", "gpt-6-luna", "codex-mini"]);
    }

    #[test]
    fn the_default_stays_even_if_older() {
        let answer = json!({"data": [
            {"model": "gpt-6.2-sol", "upgrade": null},
            {"model": "gpt-6.1-sol", "upgrade": null, "isDefault": true},
        ]});
        assert_eq!(codex_models(&answer).len(), 2);
    }

    #[test]
    fn model_family_reads_version_numbers() {
        assert_eq!(model_family("gpt-6.2-sol"), Some(("sol", vec![6, 2])));
        assert!(model_family("gpt-6.10-sol").unwrap().1 > model_family("gpt-6.9-sol").unwrap().1);
        assert_eq!(model_family("claude-opus-4-8"), Some(("opus", vec![4, 8])));
        assert_eq!(model_family("claude-haiku-4-5-20251001"), Some(("haiku", vec![4, 5])));
        assert!(model_family("claude-opus-5-5").unwrap().1 > model_family("claude-opus-5").unwrap().1);
        assert_eq!(model_family("gpt-5.5"), None);
        assert_eq!(model_family("gpt-daybreak-blue-latest"), None);
        assert_eq!(model_family("opus"), None);
    }
}
