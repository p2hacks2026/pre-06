//! NEMU. の記憶（#142）：頭脳の CLI（Claude Code・Codex）によらない記憶を、NEMU. の中の MCP サーバーとして出す。
//! どちらの CLI も `127.0.0.1` のこの URL につないで、`remember`・`recall` の道具で同じ記憶を読み書きする。
//! 同じサーバーに、PC の操作を任せる道具 `use_pc`（#187）も置く。チャットの頭脳が、操作のいる頼みごとだと判断したら呼ぶ。
//! 中身は NEMU. 専用フォルダ（ドキュメント\NEMU、`folder.rs`）の `memory.json` に残る（アプリを閉じても消えない。使う人が開いて直せる）。
//! iuti さんの試作 `prototypes/agent-chat/memory.mjs`（`feature/138-agent-chat`）を Rust にしたもの。
//!
//! 設定画面では、覚えていることを一覧で見て、1つずつ消せる（#165）。チャットで「忘れて」と言うと、頭脳が `forget` で消す。
//!
//! 層は2つ。性格・口調は固定で、`chat.rs` の `PERSONA` が渡す（ここでは書き換えない）。
//! - user：使う人について覚えていること（会話から足していく）
//! - recent：最近の出来事の短いメモ（古いものから消す）

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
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

/// 記憶の MCP サーバーを立てて（2回目からは立てたもの）、つなぐ URL を返す。
/// URL にはでたらめな文字列を入れ、ほかのアプリから当てずっぽうでつながれないようにする
pub fn serve(file: PathBuf) -> Result<String, String> {
    if let Some(url) = URL.get() {
        return Ok(url.clone());
    }
    MEMORY.get_or_init(|| Mutex::new(Memory::load(file)));
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| format!("記憶のサーバーを立てられなかった: {e}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let route = format!("/mcp-{}", secret());
    let url = format!("http://127.0.0.1:{port}{route}");
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let route = route.clone();
            std::thread::spawn(move || {
                if let Err(e) = handle(stream, &route) {
                    eprintln!("記憶のサーバー: {e}");
                }
            });
        }
    });
    Ok(URL.get_or_init(|| url).clone())
}

fn secret() -> String {
    use std::collections::hash_map::RandomState;
    use std::hash::{BuildHasher, Hasher};
    let mut h = RandomState::new().build_hasher();
    h.write_u128(
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0),
    );
    format!("{:016x}", h.finish())
}

/// HTTP のリクエスト1つを読んで答える（MCP の Streamable HTTP の、JSON で1回答える形だけ）
fn handle(stream: TcpStream, route: &str) -> std::io::Result<()> {
    let mut reader = BufReader::new(stream.try_clone()?);
    let mut first = String::new();
    reader.read_line(&mut first)?;
    let mut parts = first.split_whitespace();
    let method = parts.next().unwrap_or("").to_string();
    let path = parts.next().unwrap_or("").to_string();
    let mut length = 0usize;
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line)? == 0 || line == "\r\n" || line == "\n" {
            break;
        }
        if let Some((name, value)) = line.split_once(':') {
            if name.trim().eq_ignore_ascii_case("content-length") {
                length = value.trim().parse().unwrap_or(0);
            }
        }
    }
    let mut body = vec![0u8; length.min(1 << 20)];
    reader.read_exact(&mut body)?;

    let mut out = stream;
    if path != route {
        return respond(&mut out, "404 Not Found", None);
    }
    if method != "POST" {
        // 通知を受け取るための GET（SSE）は出さない
        return respond(&mut out, "405 Method Not Allowed", None);
    }
    let Ok(msg) = serde_json::from_slice::<Value>(&body) else {
        return respond(&mut out, "400 Bad Request", None);
    };
    match answer(&msg) {
        Some(reply) => respond(&mut out, "200 OK", Some(reply)),
        // 通知（id なし）には中身なしで答える
        None => respond(&mut out, "202 Accepted", None),
    }
}

fn respond(out: &mut TcpStream, status: &str, body: Option<Value>) -> std::io::Result<()> {
    let body = body.map(|b| b.to_string()).unwrap_or_default();
    write!(
        out,
        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    )?;
    out.flush()
}

/// JSON-RPC の1つに答える。通知なら None
fn answer(msg: &Value) -> Option<Value> {
    let id = msg.get("id")?.clone();
    let method = msg.get("method").and_then(Value::as_str).unwrap_or("");
    let params = msg.get("params").cloned().unwrap_or(Value::Null);
    let result = match method {
        "initialize" => json!({
            "protocolVersion": params.get("protocolVersion").cloned().unwrap_or(json!("2025-06-18")),
            "capabilities": { "tools": {} },
            "serverInfo": { "name": "nemu-memory", "version": "0.1.0" },
        }),
        "ping" => json!({}),
        "tools/list" => json!({ "tools": tools() }),
        "tools/call" => {
            let name = params.get("name").and_then(Value::as_str).unwrap_or("");
            let args = params.get("arguments").cloned().unwrap_or(json!({}));
            let text = call(name, &args);
            json!({ "content": [{ "type": "text", "text": text }] })
        }
        _ => {
            return Some(json!({
                "jsonrpc": "2.0",
                "id": id,
                "error": { "code": -32601, "message": "Method not found" },
            }))
        }
    };
    Some(json!({ "jsonrpc": "2.0", "id": id, "result": result }))
}

fn call(name: &str, args: &Value) -> String {
    if name == "use_pc" {
        return use_pc(args.get("task").and_then(Value::as_str).unwrap_or("").trim());
    }
    let Some(memory) = MEMORY.get() else {
        return "記憶を読めない".into();
    };
    let Ok(mut memory) = memory.lock() else {
        return "記憶を読めない".into();
    };
    match name {
        "remember" => {
            let text = args.get("text").and_then(Value::as_str).unwrap_or("").trim();
            if text.is_empty() {
                return "覚えることが空っぽ".into();
            }
            let recent = args.get("layer").and_then(Value::as_str) == Some("recent");
            match memory.remember(recent, text.to_string()) {
                Ok(()) => "覚えた".into(),
                Err(e) => format!("覚えられなかった（{e}）"),
            }
        }
        "recall" => memory.recall(args.get("query").and_then(Value::as_str).unwrap_or("")),
        "forget" => {
            let query = args.get("query").and_then(Value::as_str).unwrap_or("").trim();
            if query.is_empty() {
                return "消すものの言葉が空っぽ（全部は消さない）".into();
            }
            let gone = match memory.forget_matching(query) {
                Ok(gone) => gone,
                Err(e) => return format!("忘れられなかった。記憶はそのまま（{e}）"),
            };
            // 会話の流れを新しくし、忘れたものがあればチャットの記録からも消す（返事が終わってから。`chat::forgot`）。
            // 当てはまる記憶がなかったときは、関係ないやりとりを消さないように、ことばを渡さない
            if let Some(app) = APP.get() {
                let words = if gone.is_empty() {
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
        _ => format!("知らない道具: {name}"),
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
    let brain = if CODEX.load(Ordering::Relaxed) { crate::ai::Brain::Codex } else { crate::ai::Brain::Claude };
    if crate::ai::start(app, brain, task, true) {
        "任せた。いま NEMU. が操作している。終わったら NEMU. が「！」で使う人に知らせるので、ここでは待たずに、やりはじめたことだけをひとことで答える。".into()
    } else {
        "いまほかの操作をしているところなので、任せられなかった。終わってからもう一度頼んでと答える。".into()
    }
}

fn tools() -> Value {
    json!([
        {
            "name": "use_pc",
            "description": "使う人のパソコンのアプリやブラウザを、実際に操作する。音楽をかける・アプリで何かする・Web のページを開いて操作する、のように画面の操作がいる頼みごとに使う（調べて答えるだけなら使わない）。task には、使う人が頼んだことを、どのアプリでするかと一緒に書く（例：「MusicBee で曲をかける」）。使う人が言っていない曲名・アーティストなどは足さない。終わるのは待たずに返る。",
            "inputSchema": {
                "type": "object",
                "properties": { "task": { "type": "string" } },
                "required": ["task"]
            }
        },
        {
            "name": "remember",
            "description": "NEMU. の記憶に書く。使う人について分かったこと（好み・よく頼むこと・名前など）は layer=user、今日あったことは layer=recent。1 回に 1 つ、短い文で。",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "layer": { "type": "string", "enum": ["user", "recent"] },
                    "text": { "type": "string" }
                },
                "required": ["layer", "text"]
            }
        },
        {
            "name": "forget",
            "description": "NEMU. の記憶から消す。使う人に「〜は忘れて」と言われたときに使う。query をふくむ記憶を全部消して、消したものを返す。",
            "inputSchema": {
                "type": "object",
                "properties": { "query": { "type": "string" } },
                "required": ["query"]
            }
        },
        {
            "name": "recall",
            "description": "NEMU. の記憶を読む。query を入れるとその言葉をふくむものだけ、空なら全部。使う人について答える前に使う。",
            "inputSchema": { "type": "object", "properties": { "query": { "type": "string" } } }
        }
    ])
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
