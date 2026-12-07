//! NEMU. の記憶（#142・#165・#182）：頭脳の CLI（Claude Code・Codex）によらない記憶を、NEMU. の中の MCP サーバーとして出す。
//! どの CLI も `127.0.0.1` のこの URL につないで、同じ道具（remember・recall・finish・forget・skill）で同じ記憶を読み書きする。
//!
//! 設計と言葉の定義、ルールどうしの関係図は `docs/memory.md`、決めたわけは `docs/decisions/013-memory-and-context-rules.md`（#182）。
//! - 記録ファイルは2つの領域：**記憶領域** `memory.md`（AI が読む。`recall` が返す文と同じ形）と、
//!   **システム領域** `memory-system.json`（設定値・計算用の内部状態。AI には渡さない。「全部忘れる」でも残す）
//! - 記憶は4層：短期記憶 → エピソード記憶 → 意味記憶 → 印象。記憶どうしは、つながり（重み 0〜1）で結ぶ
//! - 数字（濃さ・確信度・重み・予想）は Rust で計算する（`mind.rs`）。ファイルの形は `store.rs`
//! - 覚えてはいけないもの（パスワード・住所・病気など）は、ほかのどのルールよりも先に `store::check` で断る

mod mind;
mod store;

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use mind::{Memory, Remember};
use store::{clock_of, date_of, id_of, now, secs_of};
pub use store::{Kind, Source, Tier};

// ---------------------------------------------------------------------------
// MCP サーバー

static MEMORY: OnceLock<Mutex<Memory>> = OnceLock::new();
static URL: OnceLock<String> = OnceLock::new();

fn shared(file: PathBuf) -> &'static Mutex<Memory> {
    MEMORY.get_or_init(|| Mutex::new(Memory::load(file)))
}

/// 記憶の MCP サーバーを立てて（2回目からは立てたもの）、つなぐ URL を返す。
/// URL にはでたらめな文字列を入れ、ほかのアプリから当てずっぽうでつながれないようにする
pub fn serve(file: PathBuf) -> Result<String, String> {
    if let Some(url) = URL.get() {
        return Ok(url.clone());
    }
    shared(file);
    let listener = TcpListener::bind("127.0.0.1:0")
        .map_err(|e| format!("記憶のサーバーを立てられなかった: {e}"))?;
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
            "serverInfo": { "name": "nemu-memory", "version": "0.2.0" },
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
    let arg = |key: &str| {
        args.get(key)
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_string()
    };
    let flag = |key: &str| args.get(key).and_then(Value::as_bool).unwrap_or(false);
    let list = |key: &str| -> Vec<String> {
        arg(key)
            .split([',', ' ', '、', '/'])
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .collect()
    };
    if name == "skill" {
        let want = arg("name");
        return crate::context::skill(&want).unwrap_or_else(|| {
            format!(
                "skill「{want}」はない。あるのは {}",
                crate::context::skill_names()
            )
        });
    }
    let Some(memory) = MEMORY.get() else {
        return "記憶を読めない".into();
    };
    let Ok(mut memory) = memory.lock() else {
        return "記憶を読めない".into();
    };
    match name {
        "remember" => {
            let request = Remember {
                kind: Kind::parse(&arg("kind")),
                source: match arg("source").as_str() {
                    "said" => Some(Source::Said),
                    "guessed" => Some(Source::Guessed),
                    _ => None,
                },
                text: arg("text"),
                replace: arg("replace"),
                checked: flag("checked"),
                day: arg("day"),
                about: list("about"),
                cues: list("cues"),
                feeling: arg("feeling"),
                keep: flag("keep"),
                carry: flag("carry"),
            };
            match memory.remember(&request) {
                Ok(done) => done,
                Err(why) => format!("覚えなかった: {why}"),
            }
        }
        "recall" => memory.recall(&arg("query"), Kind::parse(&arg("kind")), flag("deep")),
        "finish" => memory
            .finish(&arg("query"))
            .unwrap_or_else(|why| format!("できなかった: {why}")),
        "forget" => {
            let query = arg("query");
            if query.is_empty() {
                return "消すものの言葉か id が空っぽ（全部は消さない）".into();
            }
            let gone = memory.forget_matching(&query);
            if gone.is_empty() {
                format!("「{query}」の記憶はなかった")
            } else {
                format!(
                    "本当に消した:\n{}",
                    gone.iter()
                        .map(|t| format!("- {t}"))
                        .collect::<Vec<_>>()
                        .join("\n")
                )
            }
        }
        _ => format!("知らない道具: {name}"),
    }
}

/// 道具の説明。ルールの本体はシステムプロンプト（`context/rules.md`）にあり、ここには使い方の要点だけを書く
fn tools() -> Value {
    let kinds: Vec<&str> = Kind::ALL
        .iter()
        .map(|k| k.spec().key)
        .filter(|k| *k != "change")
        .collect();
    json!([
        {
            "name": "remember",
            "description": "NEMU. の記憶に1件書く。まず短期記憶に入り、会話が終わると NEMU. が下の層へ送る。1件=1つのこと、60 文字まで、主語は省く。前と同じことは、記憶にある文とまったく同じ文で書くと回数が増える。返事に「〜して」とあれば、そのとおりにする。",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "kind": { "type": "string", "enum": kinds, "description": "core=名前・呼び方 user=使う人の事実・好み taste=NEMU. の振る舞いへの好き嫌い tool=よく使うアプリ・道具 goal=目標 work=進行中・途中の作業 impression=印象（about 必須） promise=約束（day 必須） milestone=節目・記念日 event=出来事 mood=疲れ・焦りなどの様子 nemu=NEMU. 自身の思い出" },
                    "source": { "type": "string", "enum": ["said", "guessed"], "description": "said=使う人が言った guessed=会話から推測した" },
                    "text": { "type": "string", "maxLength": 60 },
                    "cues": { "type": "string", "description": "思い出すきっかけの言葉（コーヒー,朝）。使う人がこの言葉を言ったら、NEMU. がこの記憶を先に渡す" },
                    "feeling": { "type": "string", "description": "一緒に覚える気持ち（うれしい・こまった など）。残りやすく、思い出しやすくなる" },
                    "about": { "type": "string", "description": "関係する記憶の id（u3,u5）。つながりができる" },
                    "day": { "type": "string", "description": "約束の期限・節目の日付（26-12-08、今日、明日）" },
                    "replace": { "type": "string", "description": "直す記憶の id（u12）。思い出して今の文脈で言いかえる・まとめ直す・考えが変わった" },
                    "checked": { "type": "boolean", "description": "本人が言ったことや正確な記録を直すとき、本人に確かめて「変わった」と言われたら true" },
                    "keep": { "type": "boolean", "description": "本人に「覚えて」と言われた" },
                    "carry": { "type": "boolean", "description": "話が途中のまま。次の会話に持ち越す" }
                },
                "required": ["kind", "source", "text"]
            }
        },
        {
            "name": "recall",
            "description": "NEMU. の記憶を読む。今の話題に関係する言葉か id を query に入れる。合う記憶と、つながりから思い出した記憶を返す。「覚えてる？」と聞かれたら deep=true で、眠っている記憶も探す。",
            "inputSchema": {
                "type": "object",
                "properties": { "query": { "type": "string" }, "kind": { "type": "string", "enum": kinds }, "deep": { "type": "boolean" } }
            }
        },
        {
            "name": "finish",
            "description": "作業・目標・約束が終わった・叶った・果たしたときに、その id か言葉を渡す。節目（milestone）になり、つながりを引き継ぐ。",
            "inputSchema": { "type": "object", "properties": { "query": { "type": "string" } }, "required": ["query"] }
        },
        {
            "name": "forget",
            "description": "使う人に「消して」「忘れて」と言われたときだけ使う。その id か言葉をふくむ記憶を本当に消して、消したものを返す。",
            "inputSchema": { "type": "object", "properties": { "query": { "type": "string" } }, "required": ["query"] }
        },
        {
            "name": "skill",
            "description": "NEMU. の手順書（skills）を読む。名前はシステムプロンプトの skills の一覧にある。",
            "inputSchema": { "type": "object", "properties": { "name": { "type": "string" } }, "required": ["name"] }
        }
    ])
}

// ---------------------------------------------------------------------------
// アプリ（chat.rs・設定画面）から使うもの

/// 設定画面に見せる記憶1つ（#165）
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteView {
    id: String,
    tier: Tier,
    kind: Kind,
    title: String,
    /// NEMU. 自身の記憶（そうでなければ、使う人の記憶）
    nemu_owned: bool,
    text: String,
    origin: Option<String>,
    /// 最後に聞いた会話の始まり（UNIX 秒）
    at: u64,
    source: Source,
    source_label: String,
    count: u32,
    strength: f64,
    confidence: String,
    day: Option<String>,
    feeling: Option<String>,
    cues: Vec<String>,
    dormant: bool,
    /// 短期記憶の予想（必要予想なら true）
    need: Option<bool>,
    /// つながった記憶（id・文・重み）
    links: Vec<(String, String, f64)>,
}

/// 覚えていることの一覧（設定画面の「NEMU. の記憶」）。チャットをまだ始めていなくても、ファイルから読む
pub fn list(file: PathBuf) -> Vec<NoteView> {
    let Ok(memory) = shared(file).lock() else {
        return Vec::new();
    };
    let m = &*memory;
    m.notes
        .iter()
        .map(|n| {
            let (date, clock) = n.last.split_once(' ').unwrap_or((&n.last, "00:00"));
            let (h, mi) = clock.split_once(':').unwrap_or(("0", "0"));
            let at = secs_of(date)
                + h.parse::<u64>().unwrap_or(0) * 3600
                + mi.parse::<u64>().unwrap_or(0) * 60;
            let spec = n.kind.spec();
            NoteView {
                id: n.label(),
                tier: if n.short { Tier::Short } else { spec.tier },
                kind: n.kind,
                title: spec.title.to_string(),
                nemu_owned: spec.nemu_owned,
                text: n.text.clone(),
                origin: n.origin.clone(),
                at: at.saturating_sub(9 * 3600),
                source: n.source,
                source_label: n.source.label().to_string(),
                count: n.count,
                strength: (m.strength(n) * 10.0).round() / 10.0,
                confidence: m.confidence(n).to_string(),
                day: n.day.clone(),
                feeling: n.feeling.clone(),
                cues: n.cues.clone(),
                dormant: n.dormant,
                need: n.need,
                links: m
                    .neighbors(n.id)
                    .into_iter()
                    .take(5)
                    .filter_map(|(o, w)| {
                        m.index(o).map(|j| {
                            (
                                m.notes[j].label(),
                                m.notes[j].text.clone(),
                                (w * 100.0).round() / 100.0,
                            )
                        })
                    })
                    .collect(),
            }
        })
        .collect()
}

/// 記憶を1つ、本当に消す（設定画面の「忘れる」）。消したら true
pub fn forget_one(file: PathBuf, id: &str) -> bool {
    let Ok(mut memory) = shared(file).lock() else {
        return false;
    };
    let Some(i) = id_of(id).and_then(|id| memory.index(id)) else {
        return false;
    };
    memory.remove(i);
    memory.save();
    true
}

/// 記憶を1つ直す（設定画面の「直す」）。使う人が書いたものは「本人が書いた」になり、確定する。機微な内容は断る
pub fn edit(file: PathBuf, id: &str, text: &str) -> Result<(), String> {
    let mut memory = shared(file).lock().map_err(|e| e.to_string())?;
    let text = store::check(text, memory.set().text_max)?;
    let i = id_of(id)
        .and_then(|id| memory.index(id))
        .ok_or("その記憶は、もうなかったよ")?;
    let before = memory.notes[i].clone();
    if before.kind == Kind::Impression && before.text != text {
        let mut change = memory.new_note(Kind::Change, before.source, before.text.clone());
        change.count = before.count;
        let cid = change.id;
        memory.notes.push(change);
        memory.link(cid, before.id, 0.5);
    }
    let n = &mut memory.notes[i];
    n.text = text;
    n.origin = None;
    n.source = Source::Wrote;
    n.dormant = false;
    n.last = clock_of(now());
    memory.save();
    Ok(())
}

/// いつも渡す記憶（頭脳を起動するときに、システムプロンプトのあとに入れる）
pub fn always(file: PathBuf) -> String {
    shared(file)
        .lock()
        .map(|m| m.always(now()))
        .unwrap_or_default()
}

/// 話しかけられたとき：会話の区切りと時間帯のくせを数え、AI に渡す前置き（日時・きっかけで思い出したこと・NEMU. のメモ）を返す
pub fn begin_turn(file: PathBuf, said: &str) -> String {
    shared(file)
        .lock()
        .map(|mut m| m.begin_turn(now(), said))
        .unwrap_or_default()
}

/// 返事が終わったとき：一緒に使われた記憶のつながりを強くする
pub fn end_turn(file: PathBuf) {
    if let Ok(mut m) = shared(file).lock() {
        m.end_turn();
    }
}

/// 眠っている間の整理（頭脳を止めるとき・しばらく話しかけられないとき・NEMU. を終了するとき）。
/// only_if_idle なら、会話が続いているあいだ（最後に話しかけられてから conversationGapMinutes 以内）は何もしない
pub fn sleep(file: PathBuf, only_if_idle: bool) {
    if let Ok(mut m) = shared(file).lock() {
        if m.sys.conversation.is_empty() {
            return;
        }
        let now = now();
        if only_if_idle
            && now.saturating_sub(m.sys.last_turn) <= m.set().conversation_gap_minutes * 60
        {
            return;
        }
        m.sleep(now);
        m.sys.conversation.clear();
        m.save();
    }
}

/// いま声をかける約束があれば、そのセリフ
pub fn due_reminder(file: PathBuf) -> Option<String> {
    shared(file)
        .lock()
        .ok()
        .and_then(|mut m| m.due_reminder(now()))
}

/// 記憶を書き出す（設定画面の「書き出す」）。dir に `NEMU-memory-26-12-07.md` を作り、その場所を返す
pub fn export(file: PathBuf, dir: &Path) -> Result<PathBuf, String> {
    let memory = shared(file).lock().map_err(|e| e.to_string())?;
    let out = dir.join(format!("NEMU-memory-{}.md", date_of(now())));
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    std::fs::write(&out, memory.render()).map_err(|e| e.to_string())?;
    Ok(out)
}

/// バックアップの一覧（新しい順のファイル名）
pub fn backups(file: PathBuf) -> Vec<String> {
    mind::backups(&file)
}

/// バックアップから戻す（設定画面の「復元」）。いまの記憶は、戻す前に今日のバックアップとして残さない（同じ日のものを上書きしないため）
pub fn restore(file: PathBuf, name: &str) -> Result<(), String> {
    if !mind::backups(&file).iter().any(|n| n == name) {
        return Err("そのバックアップは見つからなかったよ".into());
    }
    let text =
        std::fs::read_to_string(mind::backup_dir(&file).join(name)).map_err(|e| e.to_string())?;
    let parsed = store::parse(&text);
    let mut memory = shared(file).lock().map_err(|e| e.to_string())?;
    memory.notes = parsed.notes;
    memory.links = parsed.links;
    memory.habit = parsed.habit;
    memory.active.clear();
    memory.hints.clear();
    memory.save();
    Ok(())
}

/// 記憶を全部、本当に消す（設定画面の「全部忘れる」）。システム領域の設定値と答え合わせは残す。バックアップも消す
pub fn forget(file: PathBuf) {
    if let Ok(mut memory) = shared(file.clone()).lock() {
        memory.notes.clear();
        memory.links.clear();
        memory.habit = Default::default();
        memory.active.clear();
        memory.hints.clear();
        memory.sys.conversation.clear();
        memory.sys.reminded.clear();
        memory.save();
    }
    let _ = std::fs::remove_dir_all(mind::backup_dir(&file));
    if let Some(json) = file.parent().map(|d| d.join("memory.json")) {
        let _ = std::fs::remove_file(json);
    }
}

#[cfg(test)]
mod tests;
