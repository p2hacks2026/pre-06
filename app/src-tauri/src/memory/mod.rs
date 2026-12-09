//! NEMU. の記憶（#142・#284）：NEMU.の頭脳の CLI（Claude Code・Codex）によらない記憶を、NEMU. の中の MCP サーバーとして出す。
//! どちらの CLI も `127.0.0.1` のこの URL につないで、同じ記憶を読み書きする。同じサーバーに、PC の操作を任せる道具 `use_pc`（#187）も置く。
//!
//! 記憶の形は OpenClaw の Memory に合わせた（#284、こうのすけ 12/9「OpenClawでやろう」）。ファイルはドキュメント\NEMU に置き、使う人が開いて直せる。
//! - 長期記憶 `MEMORY.md`：会話のはじめに毎回、NEMU.の頭脳への指示（`chat/` の PERSONA のあと）に入れる
//! - 日記（短期記憶）`memory/YYYY-MM-DD.md`：今日と昨日の分を、会話の最初のひとことの前に入れる。古い日は `memory_search` で探す
//! - 会話が終わるとき（NEMU.の頭脳の切り替え・会話を新しくする・アプリを閉じる）、最近のやりとりを `memory/YYYY-MM-DD-HHMM.md` に残す
//! - 会話が長くなって CLI が詰める（compaction）前に、黙って一回「残すことを日記に書いて」と頼む（`FLUSH_PROMPT`）
//! - Dreaming（`dreaming.rs`）：毎日 3 時に、何度も思い出された日記の行だけを `MEMORY.md` に移す。記録は `DREAMS.md`
//!
//! 道具：`memory_search`・`memory_get`・`memory_write`・`memory_edit`・`forget`・`use_pc`。
//! 設定画面では、覚えていることを一覧で見て、1 つずつ消せる（#165）。チャットで「忘れて」と言うと、頭脳が `forget` で消す。

mod dreaming;
mod files;
mod recall;
mod search;

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use chrono::{Duration as Days, Local, NaiveDateTime};
use rmcp::handler::server::wrapper::Parameters;
use rmcp::{schemars, tool, tool_router, ErrorData};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use files::Store;
pub use files::Note as NoteView;

/// 長期記憶を指示に入れる長さの上限（OpenClaw の bootstrapMaxChars）。越えたら、ファイルはそのままで入れる分だけ切る
const LONG_MAX_CHARS: usize = 20_000;
/// 会話のはじめに入れる最近の日記の長さの上限
const STARTUP_MAX_CHARS: usize = 12_000;
/// 会話が終わったときに日記に残す、最近のやりとりの数（OpenClaw の session-memory と同じ 15）
const SESSION_MESSAGES: usize = 15;
/// `memory_get` で一度に返す長さの上限
const GET_MAX_CHARS: usize = 12_000;

/// NEMU.の頭脳への記憶の使い方の指示（OpenClaw のワークスペースの AGENTS.md の「Memory」を NEMU. 向けにしたもの）
pub const GUIDE: &str = "## 記憶
あなたは会話のたびに、まっさらな状態で目を覚ます。続きを覚えているのは、記憶のファイルだけ（nemu_memory の道具で読み書きする）。
- 日記 `memory/YYYY-MM-DD.md`：その日あったことの生のメモ。memory_write の file=daily で足す（1 回に 1 つ、短い文で）。今日と昨日の日記は、会話の最初のひとことの前に渡される。
- 長期記憶 `MEMORY.md`：使う人の好み・名前・決めたこと・ずっと覚えておくことの要約。生の記録は書かない。memory_write の file=long_term で足し、memory_edit で直す。古くなったものは消す。下にあるのが、会話のはじめに読んだ中身。
- 覚えておきたいことは、頭の中だけで覚えずにファイルに書く。「覚えておいて」と言われたら、日記か MEMORY.md に書く。
- 使う人のことや前に話したことを聞かれたら、答える前に memory_search で探す。くわしく読むときは memory_get。
- 使う人に「〜は忘れて」と言われたら forget で消して、忘れたと伝える。
- パスワードなどの秘密は、頼まれない限り書かない。
- 夜のあいだに、何度も思い出された日記の行は、NEMU. のアプリが自動で MEMORY.md に移す（Dreaming）。";

/// 会話が詰められる前に、黙って頼む（OpenClaw の pre-compaction memory flush。答えはチャットに出さない）
pub const FLUSH_PROMPT: &str = "（これは使う人のことばではなく、NEMU. のアプリからの知らせ）会話がもうすぐ詰められる。\
まだファイルに書いていない、残しておくべきこと（使う人のこと・決めたこと・頼まれたこと）があれば、memory_write の file=daily で今日の日記に足して。\
MEMORY.md と DREAMS.md はこのときは直さない。残すことがなければ NO_REPLY とだけ答える。";

/// 記憶のファイルを同時に書かないための鍵（道具・設定画面・Dreaming・会話の終わり）
static LOCK: Mutex<()> = Mutex::new(());
static URL: OnceLock<String> = OnceLock::new();
/// `use_pc` で操作を任せるためのアプリ
static APP: OnceLock<AppHandle> = OnceLock::new();
/// いまのチャットの頭脳が Codex か（`use_pc` で同じ頭脳に操作を任せる）
static CODEX: AtomicBool = AtomicBool::new(false);

fn store() -> Store {
    Store::new(crate::folder::root())
}

fn now() -> NaiveDateTime {
    Local::now().naive_local()
}

/// 鍵をかけて `work` をする
fn locked<T>(work: impl FnOnce(&Store) -> T) -> T {
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    work(&store())
}

/// 起動したときに1回呼ぶ：前の形の記憶（`memory.json`）を引っ越して、Dreaming の時計を立てる
pub fn init(app: &AppHandle) {
    let _ = APP.set(app.clone());
    let mut olds = vec![crate::folder::root().join("memory.json")];
    // もっと前の置き場所（アプリのデータのフォルダ）
    if let Ok(dir) = app.path().app_data_dir() {
        olds.push(dir.join("memory.json"));
    }
    for old in olds {
        if let Err(e) = locked(|s| s.migrate_json(&old)) {
            eprintln!("{e}");
        }
    }
    start_dreaming();
}

/// `use_pc` で使うアプリと、いまのチャットの頭脳を知らせる（返事を作る前に呼ぶ）
pub fn set_chat(app: &AppHandle, codex: bool) {
    let _ = APP.set(app.clone());
    CODEX.store(codex, Ordering::Relaxed);
}

/// 記憶の MCP サーバーを立てて（2回目からは立てたもの）、つなぐ URL を返す（立て方は `mcp.rs`）
pub fn serve() -> Result<String, String> {
    if let Some(url) = URL.get() {
        return Ok(url.clone());
    }
    let url = crate::mcp::serve("記憶のサーバー", Tools)?;
    Ok(URL.get_or_init(|| url).clone())
}

/// NEMU.の頭脳への指示に入れる、記憶の使い方と長期記憶の中身
pub fn instructions() -> String {
    let long = locked(|s| s.read_rel(files::LONG)).unwrap_or_default();
    let long = long.trim();
    let body = if long.is_empty() {
        "（まだ何も書いていない）".to_string()
    } else if long.chars().count() > LONG_MAX_CHARS {
        let head: String = long.chars().take(LONG_MAX_CHARS).collect();
        format!("{head}\n…（長いので、ここまで。続きは memory_get で MEMORY.md を読む）")
    } else {
        long.to_string()
    };
    format!("{GUIDE}\n\n## 長期記憶（MEMORY.md の中身）\n\n{body}")
}

/// 箱庭（`life/`）の出来事を、その時刻の日記に 1 行足す（「（箱庭）」を付けて、使う人とのことと分ける）
pub fn append_life(at: NaiveDateTime, text: &str) {
    if let Err(e) = locked(|s| s.append_daily(at, &format!("（箱庭）{text}"))) {
        eprintln!("箱庭の出来事を日記に書けなかった: {e}");
    }
}

/// 会話の最初のひとことの前に入れる、今日と昨日の日記（OpenClaw の startup context）。なければ None
pub fn startup_context() -> Option<String> {
    let now = now();
    let since = now.date() - Days::days(1);
    let parts: Vec<String> = locked(|s| {
        s.daily_files()
            .into_iter()
            .filter(|(d, _)| *d >= since)
            .filter_map(|(_, rel)| {
                let text = s.read_rel(&rel).ok()?;
                let text = text.trim();
                (!text.is_empty()).then(|| format!("### {rel}\n{text}"))
            })
            .collect()
    });
    if parts.is_empty() {
        return None;
    }
    let mut all = parts.join("\n\n");
    if all.chars().count() > STARTUP_MAX_CHARS {
        all = all.chars().take(STARTUP_MAX_CHARS).collect::<String>() + "\n…（長いので、ここまで）";
    }
    Some(format!(
        "（ここから下の「最近の日記」は、使う人のことばではない。会話のはじめに NEMU. のアプリが日記を読んで渡したもの）\n\
         ## 最近の日記（今日と昨日）\n\n{all}\n\n（ここまで。ここから下が、使う人のことば）\n\n"
    ))
}

/// 会話が終わった：最近のやりとりを日記（`memory/YYYY-MM-DD-HHMM.md`）に残す（OpenClaw の session-memory）。
/// `turns` は（使う人のことば, NEMU. の返事）
pub fn save_session(turns: &[(String, String)]) {
    if turns.is_empty() {
        return;
    }
    let now = now();
    let mut lines: Vec<String> = Vec::new();
    for (user, nemu) in turns {
        lines.push(format!("- 使う人: {}", clip(user, 500)));
        if !nemu.trim().is_empty() {
            lines.push(format!("- NEMU.: {}", clip(nemu, 500)));
        }
    }
    let start = lines.len().saturating_sub(SESSION_MESSAGES);
    let body = format!("# {} の会話\n\n{}\n", now.format("%Y-%m-%d %H:%M"), lines[start..].join("\n"));
    let result = locked(|s| {
        let stem = format!("{}/{}", files::DAILY_DIR, now.format("%Y-%m-%d-%H%M"));
        let mut rel = format!("{stem}.md");
        let mut n = 2;
        while s.resolve(&rel).is_some_and(|p| p.exists()) {
            rel = format!("{stem}-{n}.md");
            n += 1;
        }
        let path = s.resolve(&rel).ok_or("日記の場所を作れない")?;
        files::write(&path, &body)
    });
    if let Err(e) = result {
        eprintln!("会話を日記に残せなかった: {e}");
    }
}

fn clip(text: &str, max: usize) -> String {
    let line = files::one_line(text);
    if line.chars().count() <= max {
        return line;
    }
    line.chars().take(max).collect::<String>() + "…"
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
struct SearchArgs {
    /// 探す言葉
    query: String,
    /// 返す数（はじめは 6）
    #[serde(default)]
    max_results: Option<usize>,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct GetArgs {
    /// 読むファイル（MEMORY.md・DREAMS.md・memory/2026-12-08.md など）
    path: String,
    /// 何行目から読むか（1 から。はじめは 1）
    #[serde(default)]
    from: Option<usize>,
    /// 何行読むか（はじめは全部）
    #[serde(default)]
    lines: Option<usize>,
}

#[derive(Deserialize, schemars::JsonSchema)]
#[serde(rename_all = "snake_case")]
enum Target {
    /// 今日の日記（その日あったこと）
    Daily,
    /// 長期記憶 MEMORY.md（使う人の好み・決めたこと・ずっと覚えておくこと）
    LongTerm,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct WriteArgs {
    /// 今日の日記は daily、長期記憶は long_term
    file: Target,
    /// 書くこと（1 つ、短い文で）
    text: String,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct EditArgs {
    /// 直すファイル（MEMORY.md か memory/2026-12-08.md など）
    path: String,
    /// 直す前の文（ファイルの中にちょうど 1 か所あるもの）
    old_text: String,
    /// 直したあとの文。空なら消す
    #[serde(default)]
    new_text: String,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct ForgetArgs {
    /// この言葉をふくむ記憶を全部消す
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
        description = "NEMU. の記憶（MEMORY.md と日記 memory/*.md）を言葉で探す。使う人のことや前に話したことを答える前に使う。見つかったファイルと行と中身を返す。"
    )]
    async fn memory_search(&self, Parameters(args): Parameters<SearchArgs>) -> Result<String, ErrorData> {
        blocking(move || memory_search(args.query.trim(), args.max_results.unwrap_or(search::MAX_RESULTS))).await
    }

    #[tool(description = "NEMU. の記憶のファイル（MEMORY.md・DREAMS.md・memory/YYYY-MM-DD.md）を読む。from と lines で一部だけ読める。")]
    async fn memory_get(&self, Parameters(args): Parameters<GetArgs>) -> Result<String, ErrorData> {
        blocking(move || memory_get(&args.path, args.from, args.lines)).await
    }

    #[tool(
        description = "NEMU. の記憶に 1 つ書く。その日あったことは file=daily（今日の日記）、使う人の好み・名前・決めたことのようにずっと覚えておくことは file=long_term（MEMORY.md）。1 回に 1 つ、短い文で。"
    )]
    async fn memory_write(&self, Parameters(args): Parameters<WriteArgs>) -> Result<String, ErrorData> {
        blocking(move || memory_write(matches!(args.file, Target::LongTerm), args.text.trim())).await
    }

    #[tool(description = "NEMU. の記憶のファイル（MEMORY.md や日記）の文を直す。old_text をちょうど 1 か所ふくむこと。new_text が空なら消す。古くなった長期記憶を直すのに使う。")]
    async fn memory_edit(&self, Parameters(args): Parameters<EditArgs>) -> Result<String, ErrorData> {
        blocking(move || memory_edit(&args.path, &args.old_text, &args.new_text)).await
    }

    #[tool(
        description = "NEMU. の記憶から消す。使う人に「〜は忘れて」と言われたときに使う。query をふくむ記憶を、長期記憶・日記・夢の記録から全部消して、消したものを返す。"
    )]
    async fn forget(&self, Parameters(args): Parameters<ForgetArgs>) -> Result<String, ErrorData> {
        blocking(move || forget_matching(args.query.trim())).await
    }
}

/// 道具の中身は、ファイルの読み書きや NEMU. の体を動かす準備で止まることがあるので、tokio のスレッドの外でする
async fn blocking(work: impl FnOnce() -> String + Send + 'static) -> Result<String, ErrorData> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| ErrorData::internal_error(e.to_string(), None))
}

fn memory_search(query: &str, max: usize) -> String {
    if query.is_empty() {
        return "探す言葉が空っぽ".into();
    }
    let max = max.clamp(1, 20);
    let result = locked(|s| -> Result<Vec<search::Hit>, String> {
        let mut chunks = Vec::new();
        for rel in s.searchable() {
            chunks.extend(search::chunks(&rel, &s.read_rel(&rel)?));
        }
        let hits = search::search(&chunks, query, max);
        // 日記の行が思い出されたことを数える（Dreaming が長期記憶に移すかを決めるのに使う）
        recall::record(s, query, &hits, recall::Signal::Recall, false, now())?;
        Ok(hits)
    });
    match result {
        Err(e) => format!("記憶を探せなかった（{e}）"),
        Ok(hits) if hits.is_empty() => format!("「{query}」に合う記憶はなかった"),
        Ok(hits) => {
            let mut out = format!("「{query}」で見つかった記憶（{} 件）:\n", hits.len());
            for (i, h) in hits.iter().enumerate() {
                out.push_str(&format!(
                    "{}. {}:{}-{}（点数 {:.2}）\n   {}\n",
                    i + 1,
                    h.chunk.path,
                    h.chunk.start,
                    h.chunk.end,
                    h.score,
                    h.chunk.snippet
                ));
            }
            out
        }
    }
}

fn memory_get(path: &str, from: Option<usize>, lines: Option<usize>) -> String {
    let text = match locked(|s| s.read_rel(path)) {
        Ok(t) => t,
        Err(e) => return e,
    };
    if text.is_empty() {
        return format!("{path} はまだない（空っぽ）");
    }
    let from = from.unwrap_or(1).max(1);
    let all: Vec<&str> = text.lines().collect();
    let take = lines.unwrap_or(all.len());
    let part = all.iter().skip(from - 1).take(take).copied().collect::<Vec<_>>().join("\n");
    if part.chars().count() > GET_MAX_CHARS {
        return part.chars().take(GET_MAX_CHARS).collect::<String>() + "\n…（長いので、ここまで。from と lines で続きを読む）";
    }
    part
}

fn memory_write(long_term: bool, text: &str) -> String {
    if text.is_empty() {
        return "書くことが空っぽ".into();
    }
    let result = locked(|s| if long_term { s.append_long(text).map(|_| files::LONG.to_string()) } else { s.append_daily(now(), text) });
    match result {
        Ok(rel) => format!("書いた（{rel}）"),
        Err(e) => format!("書けなかった（{e}）"),
    }
}

fn memory_edit(path: &str, old: &str, new: &str) -> String {
    match locked(|s| s.edit(path, old, new)) {
        Ok(()) if new.is_empty() => format!("{path} から消した"),
        Ok(()) => format!("{path} を直した"),
        Err(e) => format!("直せなかった（{e}）"),
    }
}

fn forget_matching(query: &str) -> String {
    if query.is_empty() {
        return "消すものの言葉が空っぽ（全部は消さない）".into();
    }
    let gone = match locked(|s| s.forget(query).and_then(|gone| recall::forget(s, query).map(|_| gone))) {
        Ok(gone) => gone,
        Err(e) => return format!("忘れられなかった（{e}）"),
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


/// 覚えていることの一覧（設定画面の「NEMU. の記憶」）。チャットをまだ始めていなくても、ファイルから読む
pub fn list() -> Vec<NoteView> {
    locked(|s| s.notes())
}

/// 記憶を 1 行消す（設定画面の「忘れる」）。消せたら Ok(true)、もうなければ Ok(false)
pub fn forget_one(note: &NoteView) -> Result<bool, String> {
    locked(|s| {
        let found = s.forget_line(&note.path, &note.line)?;
        if found {
            recall::forget(s, &note.text)?;
        }
        Ok(found)
    })
}

/// 記憶を全部消す（設定画面の「チャットの記録を消す」）。Dreaming のオンオフは残す
pub fn clear() -> Result<(), String> {
    locked(|s| {
        let state = dreaming::load_state(s);
        s.clear()?;
        dreaming::save_state(s, &dreaming::State { enabled: state.enabled, ..Default::default() })
    })
}

/// 設定画面に見せる Dreaming の状態
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DreamingView {
    enabled: bool,
    /// 最後にした時刻（YYYY-MM-DDTHH:MM:SS）
    last_at: Option<String>,
    last_promoted: usize,
    /// 記憶のフォルダ（ドキュメント\NEMU）
    folder: String,
}

/// Dreaming の状態（設定画面）
#[tauri::command]
pub fn memory_dreaming() -> DreamingView {
    let state = locked(dreaming::load_state);
    DreamingView {
        enabled: state.enabled,
        last_at: state.last_at,
        last_promoted: state.last_promoted,
        folder: crate::folder::root().display().to_string(),
    }
}

/// Dreaming のオンオフ（設定画面）
#[tauri::command]
pub fn set_memory_dreaming(enabled: bool) -> Result<(), String> {
    locked(|s| {
        let mut state = dreaming::load_state(s);
        state.enabled = enabled;
        dreaming::save_state(s, &state)
    })
}

/// Dreaming の時計：1 分ごとに見て、3 時を過ぎていて今日まだなら、する
fn start_dreaming() {
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_secs(60));
        if crate::tray::is_quitting() {
            break;
        }
        let now = now();
        if !locked(|s| dreaming::due(&dreaming::load_state(s), now)) {
            continue;
        }
        let result = locked(|s| dreaming::sweep(s, now));
        match result {
            Ok(report) => {
                eprintln!("Dreaming：{} 件を長期記憶に移した", report.promoted.len());
                // 夢日記は、別に CLI を 1 回だけ起動して書いてもらう（チャットの会話には混ぜない。待つあいだは鍵をかけない）
                if let Some(text) = dreaming::diary_prompt(&report).and_then(|prompt| ask_once(&prompt)) {
                    if let Err(e) = locked(|s| dreaming::append_diary(s, &text)) {
                        eprintln!("夢日記を書けなかった: {e}");
                    }
                }
            }
            Err(e) => {
                eprintln!("Dreaming できなかった: {e}");
                // 次の 1 分でまたやり直さないよう、今日はしたことにする
                locked(|s| {
                    let mut state = dreaming::load_state(s);
                    state.last_day = Some(now.date().format("%Y-%m-%d").to_string());
                    let _ = dreaming::save_state(s, &state);
                });
            }
        }
    });
}

/// NEMU.の頭脳の CLI を、道具なしで 1 回だけ起動して答えをもらう（夢日記・箱庭の出来事）。使えなければ None
pub(crate) fn ask_once(prompt: &str) -> Option<String> {
    use std::io::{Read, Write};
    use std::process::{Command, Stdio};
    let (brain, exe) = crate::cli::BRAINS.iter().find_map(|&b| b.find().map(|exe| (b, exe)))?;
    let work = crate::folder::work().ok()?;
    // 夢日記と箱庭が同時に呼んでも、答えのファイルが重ならないようにする
    static CALLS: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let call = CALLS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let out_file = crate::folder::logs().ok()?.join(format!("nemu-ask-{}-{call}.txt", std::process::id()));
    let mut command = crate::chrome::hidden(Command::new(exe));
    match brain {
        crate::cli::Brain::Claude => {
            command.args(["-p", "--output-format", "text", "--tools", "", "--strict-mcp-config", "--no-session-persistence"]);
        }
        crate::cli::Brain::Codex => {
            command.args(["exec", "--skip-git-repo-check", "--ephemeral", "-s", "read-only", "-o"]).arg(&out_file).arg("-");
        }
    }
    let mut child = command
        .current_dir(work)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    child.stdin.take()?.write_all(prompt.as_bytes()).ok()?;
    let mut stdout = child.stdout.take()?;
    let reader = std::thread::spawn(move || {
        let mut text = String::new();
        let _ = stdout.read_to_string(&mut text);
        text
    });
    let started = std::time::Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if started.elapsed() > Duration::from_secs(120) => {
                crate::ai::kill_tree(&mut child);
                return None;
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(200)),
            Err(_) => return None,
        }
    }
    let printed = reader.join().ok()?;
    let text = match brain {
        crate::cli::Brain::Claude => printed,
        crate::cli::Brain::Codex => {
            let t = std::fs::read_to_string(&out_file).unwrap_or_default();
            let _ = std::fs::remove_file(&out_file);
            t
        }
    };
    let text = text.trim().to_string();
    (!text.is_empty()).then_some(text)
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

    /// 頭脳の CLI と同じ順で話しかけて、記憶の道具が見えること（外部監査⑰で rmcp に替えたので）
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
        for tool in ["use_pc", "memory_search", "memory_get", "memory_write", "memory_edit", "forget"] {
            assert!(body.contains(&format!("\"name\":\"{tool}\"")), "{tool} がない: {body}");
        }
        assert!(body.contains("\"long_term\""), "file の候補がない: {body}");
        // 道具を呼べる（記憶のファイルのほかは読ませない）
        let (_, body) = post(
            &url,
            Some(&session),
            r#"{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"memory_get","arguments":{"path":"../secret.md"}}}"#,
        );
        assert!(body.contains("記憶のファイルではない"), "{body}");
    }
}
