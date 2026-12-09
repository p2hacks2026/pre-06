//! 箱庭（NEMU. の部屋での暮らし）：使う人が見ていないあいだも、NEMU. が自分の部屋で過ごす。
//! 話のタネになる出来事は、NEMU. の日記（`memory/YYYY-MM-DD.md`、#284）に「（箱庭）」を付けて書く。
//! 会話のはじめに今日と昨日の日記が頭脳に渡るので、「今日なんかあった？」に、本当にあったことで答えられる。
//!
//! - 計算は `sim.rs`（欲求・行動・出来事）、言葉は `catalog.rs`
//! - 状態は `ドキュメント\NEMU\life\state.json` に残す。アプリを閉じていたあいだの分は、次に開いたときにまとめて進める
//!   （長く閉じていたら、さかのぼるのは `CATCH_UP_MAX` まで）。はじめて起動した日は、その日の 0 時から過ごしていたことにする
//! - 会話の途中で起きた出来事は、次に話しかけたときに「前に話してから箱庭であったこと」として頭脳に渡す（`news_for_chat`）
//! - いま何をしているかは、`life` のイベントと `life_now` のコマンドでフロントエンドに渡す（箱庭のウィンドウ・待機の動きで使う）

mod catalog;
mod sim;

use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Duration;

use chrono::{Duration as Span, Local, NaiveDateTime};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};

pub use sim::{Happening, State, View};

/// 時計を進める間隔
const TICK: Duration = Duration::from_secs(30);
/// 閉じていたあいだを、さかのぼって過ごすのはここまで（それより前は、寝て過ごしたことにする）
const CATCH_UP_MAX: Span = Span::hours(48);
/// 最近の出来事を、いくつまで残すか（`life.json` の `log`。箱庭のウィンドウで見せる）
const LOG_KEEP: usize = 300;
/// 会話の途中で頭脳に渡す出来事の数の上限
const NEWS_MAX: usize = 12;

/// 状態のファイルの中身
#[derive(Debug, Clone, Serialize, Deserialize)]
struct Saved {
    state: State,
    /// 最近の出来事（古い順）
    #[serde(default)]
    log: Vec<Happening>,
}

struct Runtime {
    saved: Saved,
    /// この時刻より後の出来事を、まだ頭脳に伝えていない
    told: NaiveDateTime,
}

static RUNTIME: Mutex<Option<Runtime>> = Mutex::new(None);

fn now() -> NaiveDateTime {
    Local::now().naive_local()
}

fn path() -> PathBuf {
    crate::folder::root().join("life").join("state.json")
}

fn load() -> Option<Saved> {
    let text = std::fs::read_to_string(path()).ok()?;
    serde_json::from_str(&text).ok()
}

fn save(saved: &Saved) {
    let path = path();
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    match serde_json::to_string_pretty(saved) {
        Ok(text) => {
            if let Err(e) = std::fs::write(&path, text) {
                eprintln!("箱庭の状態を残せなかった: {e}");
            }
        }
        Err(e) => eprintln!("箱庭の状態を残せなかった: {e}"),
    }
}

/// 長く閉じていたら、`CATCH_UP_MAX` より前は飛ばす（そのあいだは寝ていたことにする）
fn skip_long_gap(state: &mut State, now: NaiveDateTime) {
    if now - state.clock > CATCH_UP_MAX {
        let from = now - CATCH_UP_MAX;
        state.clock = from;
        state.since = from;
        state.until = from;
        state.flow_until = from;
        state.order = None;
    }
    // 時計が戻った（PC の時刻を直した）ときは、そこから進める
    if state.clock > now {
        state.clock = now;
        state.since = now;
        state.until = now;
        state.flow_until = now;
    }
}

/// 進めて、出来事を日記と記録に書く。いまの行動が替わったら true
fn step(rt: &mut Runtime, now: NaiveDateTime) -> bool {
    let before = rt.saved.state.act;
    skip_long_gap(&mut rt.saved.state, now);
    let happened = rt.saved.state.advance(now);
    for h in &happened {
        if h.diary {
            crate::memory::append_life(h.at, &h.text);
        }
    }
    rt.saved.log.extend(happened);
    let over = rt.saved.log.len().saturating_sub(LOG_KEEP);
    rt.saved.log.drain(..over);
    rt.saved.state.act != before
}

/// 起動したときに 1 回呼ぶ：閉じていたあいだの分を進めて、時計を立てる
pub fn start(app: AppHandle) {
    let first = now();
    let saved = load().unwrap_or_else(|| {
        let midnight = first.date().and_hms_opt(0, 0, 0).expect("0 時");
        let seed = first.and_utc().timestamp() as u64 ^ std::process::id() as u64;
        Saved { state: State::new(midnight, seed), log: Vec::new() }
    });
    let mut rt = Runtime { saved, told: first };
    step(&mut rt, first);
    save(&rt.saved);
    if let Ok(mut slot) = RUNTIME.lock() {
        *slot = Some(rt);
    }
    std::thread::spawn(move || loop {
        std::thread::sleep(TICK);
        if crate::tray::is_quitting() {
            break;
        }
        let view = {
            let Ok(mut slot) = RUNTIME.lock() else { continue };
            let Some(rt) = slot.as_mut() else { continue };
            let changed = step(rt, now());
            save(&rt.saved);
            changed.then(|| rt.saved.state.view())
        };
        if let Some(view) = view {
            let _ = app.emit("life", view);
        }
    });
}

/// いま NEMU. が箱庭で何をしているか（フロントエンドから呼ぶ）
#[tauri::command]
pub fn life_now() -> Option<View> {
    RUNTIME.lock().ok()?.as_ref().map(|rt| rt.saved.state.view())
}

/// 頭脳に渡す「前に話してから箱庭であったこと」。新しい会話のはじめ（`fresh`）は、日記ごと渡るので None
pub fn news_for_chat(fresh: bool) -> Option<String> {
    let mut slot = RUNTIME.lock().ok()?;
    let rt = slot.as_mut()?;
    let since = rt.told;
    rt.told = rt.saved.state.clock;
    if fresh {
        return None;
    }
    let news: Vec<&Happening> = rt.saved.log.iter().filter(|h| h.diary && h.at > since).collect();
    if news.is_empty() {
        return None;
    }
    let lines: Vec<String> = news
        .iter()
        .rev()
        .take(NEWS_MAX)
        .rev()
        .map(|h| format!("- {} {}", h.at.format("%H:%M"), h.text))
        .collect();
    let now = rt.saved.state.view();
    Some(format!(
        "（ここから下は、使う人のことばではない。NEMU. のアプリが渡した、前に話してから箱庭（あなたの部屋）であったこと）\n\
         {}\n- いまは{}（{}を流しながら）\n（ここまで。ここから下が、使う人のことば）\n\n",
        lines.join("\n"),
        now.label,
        now.flow
    ))
}

/// 「忘れて」と言われたことばの入った出来事を、箱庭の記録からも消す（日記は `memory` の `forget` が消す）
pub fn forget(words: &[String]) {
    if words.is_empty() {
        return;
    }
    if let Ok(mut slot) = RUNTIME.lock() {
        if let Some(rt) = slot.as_mut() {
            rt.saved.log.retain(|h| !words.iter().any(|w| h.text.contains(w.as_str())));
            save(&rt.saved);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::NaiveDate;

    fn at(day: u32, h: u32) -> NaiveDateTime {
        NaiveDate::from_ymd_opt(2026, 12, day).unwrap().and_hms_opt(h, 0, 0).unwrap()
    }

    #[test]
    fn long_gap_is_cut() {
        let mut s = State::new(at(1, 0), 7);
        skip_long_gap(&mut s, at(9, 12));
        assert_eq!(s.clock, at(7, 12));
        // 時計が戻ったら、そこから
        skip_long_gap(&mut s, at(5, 0));
        assert_eq!(s.clock, at(5, 0));
    }
}
