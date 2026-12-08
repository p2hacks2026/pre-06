//! NEMU. の記憶（#142）：頭脳の CLI（Claude Code・Codex）によらない記憶を、NEMU. の中の MCP サーバーとして出す。
//! どちらの CLI も `127.0.0.1` のこの URL につないで、`remember`・`recall` の道具で同じ記憶を読み書きする。
//! 同じサーバーに、PC の操作を任せる道具 `use_pc`（#187）も置く。チャットの頭脳が、操作のいる頼みごとだと判断したら呼ぶ。
//! 中身は NEMU. 専用フォルダ（ドキュメント\NEMU、`folder.rs`）の `memory.json` に残る（アプリを閉じても消えない。使う人が開いて直せる）。
//! iuti さんの試作 `prototypes/agent-chat/memory.mjs`（`feature/138-agent-chat`）を Rust にしたもの。
//!
//! 設定画面では、覚えていることを一覧で見て、1つずつ消せる（#165）。チャットで「忘れて」と言うと、頭脳が `forget` で消す。
//!
//! 層は2つ。性格・口調は固定で、`chat/` の `PERSONA` が渡す（ここでは書き換えない）。
//! - user：使う人について覚えていること（会話から足していく）
//! - recent：最近の出来事の短いメモ（古いものから消す）

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};

use rmcp::handler::server::wrapper::Parameters;
use rmcp::{schemars, tool, tool_router, ErrorData};
use serde::{Deserialize, Serialize};
use tauri::AppHandle;

/// 最近の出来事を残す数
const RECENT_MAX: usize = 20;

#[derive(Debug, Default, Clone, Serialize, Deserialize)]
struct Data {
    #[serde(default)]
    user: Vec<Note>,
    #[serde(default)]
    recent: Vec<Note>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Note {
    text: String,
    /// 覚えた時刻（UNIX 秒）
    at: u64,
}

struct Memory {
    file: PathBuf,
    data: Data,
}

impl Memory {
    /// 読めないファイル（使う人が手で直して JSON が壊れたなど）は、上書きしないよう
    /// `memory-broken-<時刻>.json` に名前を変えて残し、空から始める
    fn load(file: PathBuf) -> Self {
        let data = match std::fs::read_to_string(&file) {
            Ok(text) => serde_json::from_str(&text).unwrap_or_else(|e| {
                let broken = file.with_file_name(format!("memory-broken-{}.json", now()));
                eprintln!("記憶のファイルが読めないので {} に残した: {e}", broken.display());
                let _ = std::fs::rename(&file, &broken);
                Data::default()
            }),
            Err(_) => Data::default(),
        };
        Self { file, data }
    }

    /// ファイルに書く。途中で落ちても前の記憶が壊れないよう、一時ファイルに書いてから置きかえる
    fn save(&self) -> Result<(), String> {
        if let Some(dir) = self.file.parent() {
            std::fs::create_dir_all(dir).map_err(|e| format!("記憶のフォルダを作れなかった: {e}"))?;
        }
        let text = serde_json::to_string_pretty(&self.data).map_err(|e| e.to_string())?;
        let temp = self.file.with_extension("json.tmp");
        std::fs::write(&temp, text).map_err(|e| format!("記憶を書けなかった: {e}"))?;
        std::fs::rename(&temp, &self.file).map_err(|e| format!("記憶を書けなかった: {e}"))
    }

    /// `change` で記憶を変えて保存する。保存できなければ、変える前にもどして Err
    fn change<T>(&mut self, change: impl FnOnce(&mut Data) -> T) -> Result<T, String> {
        let before = self.data.clone();
        let result = change(&mut self.data);
        if let Err(e) = self.save() {
            self.data = before;
            return Err(e);
        }
        Ok(result)
    }

    fn remember(&mut self, recent: bool, text: String) -> Result<(), String> {
        let at = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        self.change(|data| {
            if recent {
                data.recent.push(Note { text, at });
                let over = data.recent.len().saturating_sub(RECENT_MAX);
                data.recent.drain(..over);
            } else {
                data.user.push(Note { text, at });
            }
        })
    }

    /// `query` をふくむ記憶を消して、消したものを返す（MCP の forget）
    fn forget_matching(&mut self, query: &str) -> Result<Vec<String>, String> {
        if ![&self.data.user, &self.data.recent].iter().any(|list| list.iter().any(|n| n.text.contains(query))) {
            return Ok(Vec::new());
        }
        self.change(|data| {
            let mut gone = Vec::new();
            for list in [&mut data.user, &mut data.recent] {
                list.retain(|n| {
                    let hit = n.text.contains(query);
                    if hit {
                        gone.push(n.text.clone());
                    }
                    !hit
                });
            }
            gone
        })
    }

    fn recall(&self, query: &str) -> String {
        let pick = |list: &[Note]| {
            let lines: Vec<String> = list
                .iter()
                .filter(|n| query.is_empty() || n.text.contains(query))
                .map(|n| format!("- {}", n.text))
                .collect();
            if lines.is_empty() {
                "（まだない）".to_string()
            } else {
                lines.join("\n")
            }
        };
        format!(
            "使う人について覚えていること:\n{}\n最近の出来事:\n{}",
            pick(&self.data.user),
            pick(&self.data.recent)
        )
    }
}

static MEMORY: OnceLock<Mutex<Memory>> = OnceLock::new();
static URL: OnceLock<String> = OnceLock::new();
/// `use_pc` で操作を任せるためのアプリ
static APP: OnceLock<AppHandle> = OnceLock::new();
/// いまのチャットの頭脳が Codex か（`use_pc` で同じ頭脳に操作を任せる）
static CODEX: AtomicBool = AtomicBool::new(false);

/// `use_pc` で使うアプリと、いまのチャットの頭脳を知らせる（返事を作る前に呼ぶ）
pub fn set_chat(app: &AppHandle, codex: bool) {
    let _ = APP.set(app.clone());
    CODEX.store(codex, Ordering::Relaxed);
}

/// 記憶の MCP サーバーを立てて（2回目からは立てたもの）、つなぐ URL を返す（立て方は `mcp.rs`）
pub fn serve(file: PathBuf) -> Result<String, String> {
    if let Some(url) = URL.get() {
        return Ok(url.clone());
    }
    MEMORY.get_or_init(|| Mutex::new(Memory::load(file)));
    let url = crate::mcp::serve("記憶のサーバー", Tools)?;
    Ok(URL.get_or_init(|| url).clone())
}

/// 頭脳の CLI から見た道具
#[derive(Clone)]
struct Tools;

#[derive(Deserialize, schemars::JsonSchema)]
struct UsePcArgs {
    /// 使う人が頼んだことを、どのアプリでするかと一緒に書く（例：「MusicBee で曲をかける」）。使う人が言っていない曲名・アーティストなどは足さない
    task: String,
}

#[derive(Deserialize, schemars::JsonSchema)]
#[serde(rename_all = "lowercase")]
enum Layer {
    /// 使う人について分かったこと（好み・よく頼むこと・名前など）
    User,
    /// 今日あったこと
    Recent,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct RememberArgs {
    /// 使う人のことは user、今日あったことは recent
    layer: Layer,
    /// 覚えること（1 つ、短い文で）
    text: String,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct ForgetArgs {
    /// この言葉をふくむ記憶を全部消す
    query: String,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct RecallArgs {
    /// この言葉をふくむものだけ読む。空なら全部
    #[serde(default)]
    query: String,
}

#[tool_router(server_handler)]
impl Tools {
    #[tool(
        description = "使う人のパソコンのアプリやブラウザを、実際に操作する。音楽をかける・アプリで何かする・Web のページを開いて操作する、のように画面の操作がいる頼みごとに使う（調べて答えるだけなら使わない）。終わるのは待たずに返る。"
    )]
    async fn use_pc(&self, Parameters(args): Parameters<UsePcArgs>) -> Result<String, ErrorData> {
        blocking(move || use_pc(args.task.trim())).await
    }

    #[tool(
        description = "NEMU. の記憶に書く。使う人について分かったこと（好み・よく頼むこと・名前など）は layer=user、今日あったことは layer=recent。1 回に 1 つ、短い文で。"
    )]
    async fn remember(&self, Parameters(args): Parameters<RememberArgs>) -> Result<String, ErrorData> {
        blocking(move || remember(matches!(args.layer, Layer::Recent), args.text.trim())).await
    }

    #[tool(
        description = "NEMU. の記憶から消す。使う人に「〜は忘れて」と言われたときに使う。query をふくむ記憶を全部消して、消したものを返す。"
    )]
    async fn forget(&self, Parameters(args): Parameters<ForgetArgs>) -> Result<String, ErrorData> {
        blocking(move || forget_matching(args.query.trim())).await
    }

    #[tool(
        description = "NEMU. の記憶を読む。query を入れるとその言葉をふくむものだけ、空なら全部。使う人について答える前に使う。"
    )]
    async fn recall(&self, Parameters(args): Parameters<RecallArgs>) -> Result<String, ErrorData> {
        blocking(move || recall(args.query.trim())).await
    }
}

/// 道具の中身は、ファイルの読み書きや NEMU. の体を動かす準備で止まることがあるので、tokio のスレッドの外でする
async fn blocking(work: impl FnOnce() -> String + Send + 'static) -> Result<String, ErrorData> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| ErrorData::internal_error(e.to_string(), None))
}

/// 記憶をロックして `work` をする。読めなければ None
fn with_memory<T>(work: impl FnOnce(&mut Memory) -> T) -> Option<T> {
    let mut memory = MEMORY.get()?.lock().ok()?;
    Some(work(&mut memory))
}

fn remember(recent: bool, text: &str) -> String {
    if text.is_empty() {
        return "覚えることが空っぽ".into();
    }
    match with_memory(|m| m.remember(recent, text.to_string())) {
        None => "記憶を読めない".into(),
        Some(Ok(())) => "覚えた".into(),
        Some(Err(e)) => format!("覚えられなかった（{e}）"),
    }
}

fn recall(query: &str) -> String {
    with_memory(|m| m.recall(query)).unwrap_or_else(|| "記憶を読めない".into())
}

fn forget_matching(query: &str) -> String {
    if query.is_empty() {
        return "消すものの言葉が空っぽ（全部は消さない）".into();
    }
    let gone = match with_memory(|m| m.forget_matching(query)) {
        None => return "記憶を読めない".into(),
        Some(Ok(gone)) => gone,
        Some(Err(e)) => return format!("忘れられなかった。記憶はそのまま（{e}）"),
    };
    // 会話の流れを新しくし、忘れたものがあればチャットの記録からも消す（返事が終わってから。`chat::forgot`）。
    // 当てはまる記憶がなかったときは、関係ないやりとりを消さないように、チャットにはことばを渡さない。
    // 任せた作業の記録と「！」は、記憶になくても、頼まれたことばをふくむものを消す（`tasks::forget`）
    if let Some(app) = APP.get() {
        let words = if gone.is_empty() {
            crate::tasks::forget(app, &[query.to_string()]);
            Vec::new()
        } else {
            let mut words = gone.clone();
            words.push(query.to_string());
            words
        };
        crate::chat::forgot(app, words);
    }
    if gone.is_empty() {
        format!("「{query}」をふくむ記憶はなかった")
    } else {
        format!("忘れた:\n{}", gone.iter().map(|t| format!("- {t}")).collect::<Vec<_>>().join("\n"))
    }
}

/// PC の操作を任せる（#187）。終わるのを待たずに返す。結果は終わったら NEMU. が「！」で知らせる
fn use_pc(task: &str) -> String {
    if task.is_empty() {
        return "task が空っぽ".into();
    }
    let Some(app) = APP.get() else {
        return "PC を操作できない".into();
    };
    let brain = if CODEX.load(Ordering::Relaxed) { crate::cli::Brain::Codex } else { crate::cli::Brain::Claude };
    if crate::ai::start(app, brain, task, true) {
        "任せた。いま NEMU. が操作している。終わったら NEMU. が「！」で使う人に知らせるので、ここでは待たずに、やりはじめたことだけをひとことで答える。".into()
    } else {
        "いまほかの操作をしているところなので、任せられなかった。終わってからもう一度頼んでと答える。".into()
    }
}

/// 設定画面に見せる記憶1つ（#165）
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteView {
    /// "user"（使う人のこと）か "recent"（最近の出来事）
    layer: String,
    text: String,
    /// 覚えた時刻（UNIX 秒）
    at: u64,
}

impl NoteView {
    pub fn text(&self) -> &str {
        &self.text
    }
}

fn shared(file: PathBuf) -> &'static Mutex<Memory> {
    MEMORY.get_or_init(|| Mutex::new(Memory::load(file)))
}

/// 覚えていることの一覧（設定画面の「NEMU. の記憶」）。チャットをまだ始めていなくても、ファイルから読む
pub fn list(file: PathBuf) -> Vec<NoteView> {
    let Ok(memory) = shared(file).lock() else {
        return Vec::new();
    };
    let view = |layer: &str, list: &[Note]| {
        list.iter()
            .map(|n| NoteView {
                layer: layer.into(),
                text: n.text.clone(),
                at: n.at,
            })
            .collect::<Vec<_>>()
    };
    let mut all = view("user", &memory.data.user);
    all.extend(view("recent", &memory.data.recent));
    all
}

/// 記憶を1つ消す（設定画面の「忘れる」）。同じ層・同じ時刻・同じ文のものを消す。
/// 消して保存できたら Ok(true)、もうなければ Ok(false)、保存できなければ Err（記憶はそのまま）
pub fn forget_one(file: PathBuf, note: &NoteView) -> Result<bool, String> {
    let Ok(mut memory) = shared(file).lock() else {
        return Err("記憶を読めない".into());
    };
    let recent = note.layer == "recent";
    let found = {
        let list = if recent { &memory.data.recent } else { &memory.data.user };
        list.iter().position(|n| n.at == note.at && n.text == note.text)
    };
    let Some(i) = found else { return Ok(false) };
    memory.change(|data| {
        if recent {
            data.recent.remove(i);
        } else {
            data.user.remove(i);
        }
        true
    })
}

/// 記憶を全部消す（設定画面の「チャットの記録を消す」）
pub fn forget(file: PathBuf) -> Result<(), String> {
    if let Some(memory) = MEMORY.get() {
        if let Ok(mut memory) = memory.lock() {
            return memory.change(|data| *data = Data::default());
        }
    }
    match std::fs::remove_file(file) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(format!("記憶を消せなかった: {e}")),
        _ => Ok(()),
    }
}

/// いまの時刻（UNIX 秒）
fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// HTTP で 1 回送って、答えの見出しと中身を返す
    fn post(url: &str, session: Option<&str>, body: &str) -> (String, String) {
        use std::io::{Read, Write};
        let rest = url.strip_prefix("http://").unwrap();
        let (host, path) = rest.split_at(rest.find('/').unwrap());
        let mut stream = std::net::TcpStream::connect(host).unwrap();
        stream.set_read_timeout(Some(std::time::Duration::from_secs(5))).unwrap();
        let session = session.map(|s| format!("Mcp-Session-Id: {s}\r\n")).unwrap_or_default();
        write!(
            stream,
            "POST {path} HTTP/1.1\r\nHost: {host}\r\nContent-Type: application/json\r\nAccept: application/json, text/event-stream\r\n{session}Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        )
        .unwrap();
        let mut answer = String::new();
        let _ = stream.read_to_string(&mut answer);
        let (head, body) = answer.split_once("\r\n\r\n").unwrap_or((&answer, ""));
        (head.to_string(), body.to_string())
    }

    /// 頭脳の CLI と同じ順で話しかけて、記憶の道具が 4 つ見えること（外部監査⑰で rmcp に替えたので）
    #[test]
    fn memory_server_lists_tools() {
        let url = crate::mcp::serve("記憶のサーバー", Tools).unwrap();
        let init = r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"test","version":"0"}}}"#;
        let mut tries = 0;
        let (head, body) = loop {
            let answer = post(&url, None, init);
            if answer.0.starts_with("HTTP/1.1 200") || tries > 20 {
                break answer;
            }
            tries += 1;
            std::thread::sleep(std::time::Duration::from_millis(50));
        };
        assert!(head.starts_with("HTTP/1.1 200"), "{head}");
        assert!(body.contains("serverInfo"), "{body}");
        let session = head
            .lines()
            .find_map(|l| l.split_once(':').filter(|(k, _)| k.eq_ignore_ascii_case("mcp-session-id")).map(|(_, v)| v.trim().to_string()))
            .expect("Mcp-Session-Id がない");
        post(&url, Some(&session), r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#);
        let (head, body) = post(&url, Some(&session), r#"{"jsonrpc":"2.0","id":2,"method":"tools/list"}"#);
        assert!(head.starts_with("HTTP/1.1 200"), "{head}");
        for tool in ["use_pc", "remember", "recall", "forget"] {
            assert!(body.contains(&format!("\"name\":\"{tool}\"")), "{tool} がない: {body}");
        }
        assert!(body.contains("\"recent\""), "layer の候補がない: {body}");
        // 道具を呼べる（記憶はまだ読んでいないので、読めないと答える）
        let (_, body) = post(
            &url,
            Some(&session),
            r#"{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"recall","arguments":{}}}"#,
        );
        assert!(body.contains("記憶を読めない"), "{body}");
    }

    #[test]
    fn forgets_only_matching_notes() {
        let file = std::env::temp_dir().join(format!("nemu-memory-test-{}.json", std::process::id()));
        let mut memory = Memory::load(file.clone());
        memory.remember(false, "名前はこうのすけ".into()).unwrap();
        memory.remember(false, "プリンが好き".into()).unwrap();
        memory.remember(true, "プリンを買いに行った".into()).unwrap();
        let gone = memory.forget_matching("プリン").unwrap();
        assert_eq!(gone.len(), 2);
        assert_eq!(memory.data.user.len(), 1);
        assert!(memory.data.recent.is_empty());
        // ファイルにも残っている
        let again = Memory::load(file.clone());
        assert_eq!(again.data.user[0].text, "名前はこうのすけ");
        let _ = std::fs::remove_file(file);
    }

    /// 保存できなかったら、忘れたことにしない（記憶はそのまま）
    #[test]
    fn keeps_notes_when_saving_fails() {
        let dir = std::env::temp_dir().join(format!("nemu-memory-fail-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("memory.json");
        let mut memory = Memory::load(file.clone());
        memory.remember(false, "プリンが好き".into()).unwrap();
        // 一時ファイルの場所をフォルダにして、書けなくする
        std::fs::create_dir_all(file.with_extension("json.tmp")).unwrap();
        assert!(memory.forget_matching("プリン").is_err());
        assert_eq!(memory.data.user.len(), 1);
        assert!(memory.remember(true, "新しいこと".into()).is_err());
        assert!(memory.data.recent.is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// 読めないファイルは空で上書きせず、名前を変えて残す
    #[test]
    fn keeps_a_broken_file_instead_of_overwriting_it() {
        let dir = std::env::temp_dir().join(format!("nemu-memory-broken-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("memory.json");
        std::fs::write(&file, "{ \"user\": [ { \"text\": \"手で直しそこねた\" ").unwrap();
        let mut memory = Memory::load(file.clone());
        assert!(memory.data.user.is_empty());
        memory.remember(false, "新しく覚えた".into()).unwrap();
        let broken: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().starts_with("memory-broken-"))
            .collect();
        assert_eq!(broken.len(), 1);
        assert!(std::fs::read_to_string(broken[0].path()).unwrap().contains("手で直しそこねた"));
        let _ = std::fs::remove_dir_all(dir);
    }
}
