//! ルーティン（#162）：決まった時刻や、しばらく話していないときに、NEMU. のほうから話しかける。
//!
//! 時刻になると、チャットの頭脳（`chat/` の起動しっぱなしの CLI）に「NEMU. から話しかけるひとこと」を作らせ、
//! できたら NEMU. の頭に「！」を出す。「！」をクリックすると、ひとことを吹き出しに出し、チャットの記録にも足す。
//! 頭脳はチャットと同じ会話を使うので、使う人がチャットで返事をすると、そのまま話の続きになる。
//! 頭脳に渡す道具はチャットと同じ（記憶の `memory_search`・`memory_write` など #284 と、使う人がつないだコネクタ #183）。
//! 道具の許可もチャットと同じ（フルアクセスモードなら聞かずに使う。`chat/` の `tool_allowed`）。
//!
//! 「◯分ごとに見る」ルーティン（#183）は、コネクタで予定やメールを見て、知らせることがあるときだけ「！」を出す。
//! なければ頭脳に `NONE` とだけ答えさせ、何も出さない。同じことを2回知らせないよう、前に知らせたことを頭脳に渡す。
//!
//! ルーティンの一覧は、アプリのデータのフォルダの `routines.json` に残す（設定画面で足す・消す・オンオフする）。
//! 形を変えるときは、設定画面（`app/src/routine.ts`）とブラウザ用のダミーも合わせる。

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use chrono::{Datelike, Local, NaiveDate, NaiveTime, Timelike};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::chat;
use crate::cli::Brain;
use crate::messages::{send_to_body, show_state, AgentState, BodyCommand, Emotion};

/// 時刻になったかを見る間隔
const CHECK_EVERY: Duration = Duration::from_secs(15);
/// 「◯分ごとに見る」ルーティンで、知らせることがないときの頭脳の答え
const NOTHING: &str = "NONE";
/// 「◯分ごとに見る」ルーティンで、前に知らせたことをいくつまで頭脳に渡すか
const TOLD_KEEP: usize = 10;
/// 毎日の時刻を過ぎてから、これより遅れたら出さない（朝 9 時の分を、昼に起動したときに出さない）
const DAILY_LATE: Duration = Duration::from_secs(30 * 60);
/// 毎日のルーティンを出せなかったとき（チャットの返事を考えていた・頭脳が答えなかった）、これだけ待ってやり直す
const DAILY_RETRY: Duration = Duration::from_secs(2 * 60);
/// ルーティンのひとことに添える、最近の作業の数
const TASKS_SHOWN: usize = 5;

/// ルーティン1つ
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Routine {
    /// 設定画面が付ける、ほかと重ならない名前
    pub id: String,
    pub on: bool,
    pub when: When,
    /// NEMU. にしてほしいこと（例：「おはようと言って、今日やりたいことを聞く」）
    pub ask: String,
}

/// いつ話しかけるか
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum When {
    /// 毎日、決まった時刻（"09:00"）
    Daily { time: String },
    /// 使う人と最後に話してから `minutes` 分たったとき。そのあとも、`minutes` 分ごとに話しかける
    Quiet { minutes: u32 },
    /// `minutes` 分ごとに見て、知らせることがあるときだけ話しかける（予定の前・新着メールなど #183）
    Every { minutes: u32 },
}

impl When {
    /// 頭脳に伝える「きっかけ」
    fn describe(&self) -> String {
        match self {
            When::Daily { time } => format!("毎日 {time} になった"),
            When::Quiet { minutes } => format!("使う人と {minutes} 分くらい話していない"),
            When::Every { minutes } => format!("{minutes} 分ごとの見回り"),
        }
    }
}

/// はじめて起動したときのルーティン
fn defaults() -> Vec<Routine> {
    vec![
        Routine {
            id: "morning".into(),
            on: true,
            when: When::Daily { time: "09:00".into() },
            ask: "おはようと言って、今日やりたいことを1つ聞く".into(),
        },
        Routine {
            id: "quiet".into(),
            on: true,
            when: When::Quiet { minutes: 60 },
            ask: "前に話したことや、使う人の好きなことを思い出して、ちょっとした話題をふる".into(),
        },
        // コネクタ（#183）を使う見回り。使う量が増えるので、はじめはオフ
        Routine {
            id: "before-event".into(),
            on: false,
            when: When::Every { minutes: 10 },
            ask: "カレンダーを見て、これから30分以内に始まる予定があれば、何がいつ始まるかを知らせる".into(),
        },
        Routine {
            id: "new-mail".into(),
            on: false,
            when: When::Every { minutes: 15 },
            ask: "Gmail を見て、新しく届いたメールのうち、使う人が早く知りたそうなものがあれば、だれから何のメールかを知らせる".into(),
        },
    ]
}

struct State {
    routines: Vec<Routine>,
    /// 毎日のルーティンが最後に出た日（id ごと）。起動し直しても同じ日に 2 回出さないよう、ファイルにも残す（#392）
    fired: HashMap<String, NaiveDate>,
    /// `fired` を残すファイル
    fired_file: Option<PathBuf>,
    /// 使う人と最後に話したとき（話していないときのルーティンを数える起点）
    last_talk: Instant,
    /// 「◯分ごとに見る」ルーティンを最後に見たとき・毎日のルーティンを出せなかったとき（id ごと）
    checked: HashMap<String, Instant>,
    /// 「◯分ごとに見る」ルーティンが前に知らせたこと（id ごと、新しいものが後ろ）
    told: HashMap<String, Vec<String>>,
}

impl State {
    fn save_fired(&self) {
        let Some(path) = &self.fired_file else { return };
        if let Some(dir) = path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        if let Ok(text) = serde_json::to_string(&self.fired) {
            if let Err(e) = std::fs::write(path, text) {
                eprintln!("ルーティンを出した日を残せなかった: {e}");
            }
        }
    }
}

static STATE: Mutex<Option<State>> = Mutex::new(None);
/// ルーティンのひとことを作っているあいだ true（同時に2つ作らない）
static RUNNING: AtomicBool = AtomicBool::new(false);
/// 頭脳がチャットで最後に使われたもの（ルーティンも同じ頭脳を使う）
static LAST_BRAIN: Mutex<Option<Brain>> = Mutex::new(None);

/// 起動したときに呼ぶ。ルーティンを読み、時刻を見るスレッドを立てる
pub fn start(app: AppHandle) {
    let routines = file(&app)
        .and_then(|f| std::fs::read_to_string(f).map_err(|e| e.to_string()))
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_else(defaults);
    let fired_file = fired_file(&app).ok();
    let fired = fired_file
        .as_ref()
        .and_then(|f| std::fs::read_to_string(f).ok())
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default();
    if let Ok(mut state) = STATE.lock() {
        *state = Some(State {
            routines,
            fired,
            fired_file,
            last_talk: Instant::now(),
            checked: HashMap::new(),
            told: HashMap::new(),
        });
    }
    std::thread::spawn(move || loop {
        std::thread::sleep(CHECK_EVERY);
        if crate::tray::is_quitting() {
            break;
        }
        if let Some(routine) = due() {
            let app = app.clone();
            std::thread::spawn(move || {
                if let Err(e) = run(&app, &routine, None) {
                    eprintln!("ルーティン「{}」を出せなかった: {e}", routine.ask);
                    retry_later(&routine);
                }
            });
        }
    });
}

/// 使う人と話した（チャットで話しかけた・「！」を読んだ）。話していないときのルーティンを数え直す
pub fn touch(brain: Option<Brain>) {
    if let Ok(mut state) = STATE.lock() {
        if let Some(state) = state.as_mut() {
            state.last_talk = Instant::now();
        }
    }
    if let (Some(brain), Ok(mut last)) = (brain, LAST_BRAIN.lock()) {
        *last = Some(brain);
    }
}

/// いま出すルーティン。出すと決めたものは、出したことにして返す
fn due() -> Option<Routine> {
    if RUNNING.load(Ordering::SeqCst) || crate::ai::is_running() {
        return None;
    }
    let mut guard = STATE.lock().ok()?;
    let state = guard.as_mut()?;
    // 読んでいない「！」がたまっていたら、足さない（席を外しているあいだに積もらないように。`tasks.rs`）
    if crate::tasks::unread() >= crate::tasks::NOTICE_LIMIT {
        return None;
    }
    let now = Local::now().naive_local();
    let today = now.date();
    for routine in state.routines.iter().filter(|r| r.on && !r.ask.trim().is_empty()) {
        match &routine.when {
            When::Daily { time } => {
                let Ok(at) = NaiveTime::parse_from_str(time, "%H:%M") else { continue };
                let late = now.time().signed_duration_since(at);
                let in_window = late >= chrono::TimeDelta::zero()
                    && late.to_std().is_ok_and(|d| d < DAILY_LATE);
                // 出せなかったときは、少し待ってからやり直す（`retry_later`）
                let waited = state.checked.get(&routine.id).is_none_or(|at| at.elapsed() >= DAILY_RETRY);
                if in_window && waited && state.fired.get(&routine.id) != Some(&today) {
                    state.fired.insert(routine.id.clone(), today);
                    state.save_fired();
                    return Some(routine.clone());
                }
            }
            When::Quiet { minutes } => {
                let wait = Duration::from_secs(u64::from((*minutes).max(1)) * 60);
                if state.last_talk.elapsed() >= wait {
                    // 次は、また minutes 分たってから
                    state.last_talk = Instant::now();
                    return Some(routine.clone());
                }
            }
            When::Every { minutes } => {
                let wait = Duration::from_secs(u64::from((*minutes).max(1)) * 60);
                // 起動して最初の1回は、すぐ見る
                if state.checked.get(&routine.id).is_none_or(|at| at.elapsed() >= wait) {
                    state.checked.insert(routine.id.clone(), Instant::now());
                    return Some(routine.clone());
                }
            }
        }
    }
    None
}

/// 毎日のルーティンを出せなかったら、今日はまだ出していないことに戻す（監査⑫：出す前に「出した」と書いていた）。
/// 時刻を過ぎてから `DAILY_LATE` のあいだは、`DAILY_RETRY` ごとにやり直す
fn retry_later(routine: &Routine) {
    if !matches!(routine.when, When::Daily { .. }) {
        return;
    }
    if let Ok(mut guard) = STATE.lock() {
        if let Some(state) = guard.as_mut() {
            state.fired.remove(&routine.id);
            state.save_fired();
            state.checked.insert(routine.id.clone(), Instant::now());
        }
    }
}

/// ルーティンを1つ出す：頭脳にひとことを作らせ、できたら「！」を出す。できたひとことを返す。
/// 「◯分ごとに見る」ルーティンで知らせることがなければ、何も出さずに None を返す
fn run(app: &AppHandle, routine: &Routine, brain: Option<Brain>) -> Result<Option<String>, String> {
    if RUNNING.swap(true, Ordering::SeqCst) {
        return Err("いま、ほかのルーティンを考えているところだよ".into());
    }
    let result = (|| {
        let brain = brain.or_else(|| LAST_BRAIN.lock().ok().and_then(|b| *b));
        let checking = matches!(routine.when, When::Every { .. });
        let doing = if checking { "見回っているよ" } else { "話しかけることを考えているよ" };
        show_state(app, AgentState::Thinking, Some(doing));
        let line = chat::ask_quietly(app, brain, &prompt(routine, &told(&routine.id), &crate::tasks::recent_states(TASKS_SHOWN)));
        show_state(app, AgentState::Idle, None);
        let line = line?;
        if checking && is_nothing(&line) {
            return Ok(None);
        }
        if line.trim().is_empty() {
            return Err("頭脳が何も言わなかった".into());
        }
        if checking {
            remember_told(&routine.id, &line);
        }
        if crate::tray::is_quitting() {
            return Ok(Some(line));
        }
        crate::tasks::notify(app, &line);
        Ok(Some(line))
    })();
    RUNNING.store(false, Ordering::SeqCst);
    result
}

/// 頭脳の答えが「知らせることはない」か
fn is_nothing(line: &str) -> bool {
    let line = line.trim().trim_matches(|c: char| c == '`' || c == '。' || c == '.');
    line.is_empty() || line.eq_ignore_ascii_case(NOTHING)
}

/// 忘れたこと（`chat::forgot`）を、ルーティンが前に知らせたことからも消す
pub fn forget_told(words: &[String]) {
    if let Ok(mut state) = STATE.lock() {
        if let Some(state) = state.as_mut() {
            for told in state.told.values_mut() {
                told.retain(|line| !words.iter().any(|w| line.contains(w.as_str())));
            }
        }
    }
}

/// 「◯分ごとに見る」ルーティンが前に知らせたこと
fn told(id: &str) -> Vec<String> {
    STATE
        .lock()
        .ok()
        .and_then(|state| state.as_ref().and_then(|s| s.told.get(id).cloned()))
        .unwrap_or_default()
}

fn remember_told(id: &str, line: &str) {
    if let Ok(mut state) = STATE.lock() {
        if let Some(state) = state.as_mut() {
            let told = state.told.entry(id.to_string()).or_default();
            told.push(line.trim().to_string());
            let extra = told.len().saturating_sub(TOLD_KEEP);
            told.drain(..extra);
        }
    }
}

/// 頭脳に渡す頼み。使う人のことばではないことと、いまの時刻を伝える。
/// 「◯分ごとに見る」ルーティンでは、コネクタで調べさせ、知らせることがなければ NONE と答えさせる
fn prompt(routine: &Routine, told: &[String], tasks: &[String]) -> String {
    const WEEK: [&str; 7] = ["月", "火", "水", "木", "金", "土", "日"];
    let now = Local::now();
    let weekday = WEEK[now.weekday().num_days_from_monday() as usize];
    let mut text = format!(
        "（これは使う人のことばではなく、NEMU. のアプリからの知らせ。使う人はいま話しかけていない）\n\
         NEMU. のほうから使う人に話しかける、最初のひとことを作って。\n\
         - いまは {}月{}日（{weekday}）{}:{:02}。きっかけ：{}。\n\
         - してほしいこと：{}\n\
         - 使う人のことを思い出したほうがよければ memory_search で探す。してほしいことのために、ほかの道具（コネクタ・use_pc など）も使ってよい。\n",
        now.month(),
        now.day(),
        now.hour(),
        now.minute(),
        routine.when.describe(),
        routine.ask.trim(),
    );
    if matches!(routine.when, When::Every { .. }) {
        text.push_str(&format!(
            "- 使う人がつないだコネクタの道具で調べる。\n\
             - 知らせることがないとき、調べる道具がないとき、前に知らせたことと同じ件のときは、{NOTHING} とだけ出す。\n"
        ));
        if !told.is_empty() {
            text.push_str("- 前に知らせたこと：\n");
            for line in told {
                text.push_str(&format!("  - {}\n", line.replace('\n', " ")));
            }
        }
    }
    // 頭脳の会話や日記には、前に任せた作業が「作業中」のまま残っていることがある（起動し直したあとなど）。いまの状態はこちらが正しい
    if !tasks.is_empty() {
        text.push_str("- 任せた作業のいまの状態（会話や日記と食いちがったら、こちらが正しい。作業に触れるときはこれに合わせる）：\n");
        for line in tasks {
            text.push_str(&format!("  - {line}\n"));
        }
    }
    text.push_str("- 使う人を名前で呼ぶのは、記憶に使う人の呼び名が書いてあるときだけ（サイトやアプリの名前を呼び名にしない）。\n");
    text.push_str("- ひとことの本文だけを、ふだんの返事と同じ口調と長さで出す。");
    text
}

/// NEMU. がクリックされたとき：「！」を出していれば、いちばん古い知らせを話して true を返す。
/// 途中で終わった作業の知らせなら、続けるかを確認カードで聞き、OK なら続きから AI に任せる（`tasks.rs`）
pub fn deliver(app: &AppHandle) -> bool {
    let Some(notice) = crate::tasks::take_notice(app) else { return false };
    let line = notice.text;
    if let Some(id) = notice.resume {
        let asker = app.clone();
        let question = line.clone();
        std::thread::spawn(move || {
            if crate::confirm::ask(&asker, &question, crate::messages::AgentState::Idle, || false) {
                if let Err(e) = crate::tasks::task_again(asker.clone(), id) {
                    crate::perform::say(&asker, &e, Emotion::Sad);
                }
            } else {
                let _ = crate::tasks::task_mine(asker, id);
            }
        });
        touch(None);
        return true;
    }
    send_to_body(
        app,
        BodyCommand::Say {
            id: None,
            text: chat::bubble_text(&line),
            emotion: Some(Emotion::Happy),
        },
    );
    if !notice.in_chat {
        chat::add_to_history(app, &line);
    }
    touch(None);
    true
}

/// 毎日のルーティンを出した日を残すファイル
fn fired_file(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("routines-fired.json"))
}

fn file(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("routines.json"))
}

// ---- 設定画面から呼ぶコマンド ----

/// ルーティンの一覧
#[tauri::command]
pub fn routine_list() -> Vec<Routine> {
    STATE
        .lock()
        .ok()
        .and_then(|state| state.as_ref().map(|s| s.routines.clone()))
        .unwrap_or_else(defaults)
}

/// ルーティンの一覧を置きかえて、ファイルに残す
#[tauri::command]
pub fn routine_save(app: AppHandle, routines: Vec<Routine>) -> Result<(), String> {
    for routine in &routines {
        if let When::Daily { time } = &routine.when {
            NaiveTime::parse_from_str(time, "%H:%M").map_err(|_| format!("時刻「{time}」が読めないよ"))?;
        }
    }
    let path = file(&app)?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let text = serde_json::to_string_pretty(&routines).map_err(|e| e.to_string())?;
    std::fs::write(&path, text).map_err(|e| e.to_string())?;
    if let Ok(mut state) = STATE.lock() {
        if let Some(state) = state.as_mut() {
            state.routines = routines;
        }
    }
    Ok(())
}

/// ルーティンを、時刻を待たずに出してみる（設定画面の「試す」）。できたひとことを返す（知らせることがなければ None）
#[tauri::command]
pub async fn routine_try(app: AppHandle, brain: Option<Brain>, routine: Routine) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || try_now(&app, brain, &routine))
        .await
        .map_err(|e| e.to_string())?
}

/// タスクトレイの「ルーティンを試す」：オンになっている最初のルーティンを、いま出す
pub fn try_first(app: &AppHandle) {
    let Some(routine) = routine_list().into_iter().find(|r| r.on).or_else(|| defaults().into_iter().next()) else {
        return;
    };
    let app = app.clone();
    std::thread::spawn(move || {
        let (text, emotion) = match try_now(&app, None, &routine) {
            Ok(Some(_)) => return,
            Ok(None) => ("いまは知らせることがなかったよ".to_string(), Emotion::Neutral),
            Err(e) => (e, Emotion::Sad),
        };
        send_to_body(
            &app,
            BodyCommand::Say {
                id: None,
                text: chat::bubble_text(&text),
                emotion: Some(emotion),
            },
        );
    });
}

fn try_now(app: &AppHandle, brain: Option<Brain>, routine: &Routine) -> Result<Option<String>, String> {
    run(app, routine, brain)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tells_the_brain_where_the_tasks_are() {
        let morning = defaults().remove(0);
        let text = prompt(&morning, &[], &["#10 うまくいかなかった：Hope から資料を落とす".into()]);
        assert!(text.contains("#10 うまくいかなかった") && text.contains("こちらが正しい"), "{text}");
        // 作業がなければ、作業の行は出さない
        assert!(!prompt(&morning, &[], &[]).contains("任せた作業"));
    }

    #[test]
    fn remembers_the_day_across_restarts() {
        let path = std::env::temp_dir().join(format!("nemu-routines-fired-{}.json", std::process::id()));
        let today = Local::now().date_naive();
        let state = State {
            routines: defaults(),
            fired: HashMap::from([("morning".to_string(), today)]),
            fired_file: Some(path.clone()),
            last_talk: Instant::now(),
            checked: HashMap::new(),
            told: HashMap::new(),
        };
        state.save_fired();
        // 起動し直したときと同じ読み方で、今日はもう出したと分かる
        let read: HashMap<String, NaiveDate> = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(read.get("morning"), Some(&today));
        let _ = std::fs::remove_file(path);
    }
}
