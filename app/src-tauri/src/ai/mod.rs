//! AI に任せる（#14）：AI（使う人のサブスクの Claude Code か Codex）に頼みごとを渡し、
//! AI がNEMU.の手のパーツ（`hand.rs`）で画面を読んで次の操作を決め、続けて送る。送られた操作は、NEMU. が体で演じてから本当に行う。
//!
//! 流れ：NEMU.の手のパーツの MCP サーバーを立てる → `claude -p` か `codex exec` を起動する →
//! AI が道具を呼ぶたびに、このスレッドでウィンドウを選ぶ・画面を読む・操作する → AI が終わったら、答えを NEMU. が言う。
//! 押す前に使う人の承認は取らない（フルアクセスモードをオフにすると、取り消せない操作の前だけ聞く。`confirm.rs`）。
//! AI は nemu の道具のほかに、CLI の組みこみの道具（シェルなど）と使う人のコネクタも使える。画面の操作は nemu の道具でさせ、NEMU. が演じる。
//! 止めたいときは NEMU. をクリックするか、タスクトレイの「AI を止める」、作業中の画面の「代わりにやる」。
//! 裏操作モード（#187、はじめはオン）や NEMU. が見えないときは、本物のマウス・キーボードを使わずに裏で操作し（`screen/`）、
//! NEMU. はその場で透明なパネルを指で押す。裏操作モードがオフなら、NEMU. が全身で動いて、本物のマウスで押す。
//! はじめはどのウィンドウも選ばず、AI が `list_windows` で頼みごとに合うアプリを選ぶ（なければ `open_app` で開く。設定画面の
//! 「触らせないアプリ」は除く）。専用の Chrome は、AI が 0 番を選んだときに開く。
//! ふだんの Chrome（ログインしたまま）に NEMU. の拡張が入っていれば、そのタブも一覧に出て、選ぶと拡張を通して操作する（`tab.rs`）。
//! 道具の呼び出しと時間と、AI に返した画面の一覧は、NEMU. 専用フォルダ（`folder.rs`）の `logs\nemu-ai-<時刻>.log` に残す（#36 の「かかった時間」を測るため）。
//! AI は NEMU. 専用フォルダの `work` で動く（AI が作ったファイルはそこに残る）。
//! AI の CLI のエラー出力は、終わったあとに同じファイルの最後に足す。

use std::fs::File;
use std::io::Write;
use std::path::Path;
use std::process::Child;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::sync::mpsc::{channel, RecvTimeoutError};
use std::time::{Duration, Instant};

use tauri::AppHandle;

use crate::confirm;
use crate::hand::{self, Request};
use crate::messages::{show_state, AgentState, Emotion};
use crate::perform::{self, Performer};
use crate::preview;
use crate::tasks::TaskState;
use crate::screen::Screen;
use crate::cli::Brain;

mod act;
mod launch;
mod look;

use act::{act, behind};
use launch::{answer, launch, output_len, remove_old_logs};

/// タスクトレイから頼める、決まった頼みごと
pub const TASK: &str = "明日の天気を調べて、いちばん上に出た天気予報のサイトを開いて";

/// AI がこの長さのあいだ道具を1つも呼ばなかったら、固まったとみなして止める。
/// 全体の長さでは切らない（長い頼みごとでも、手を動かしているあいだは続ける）
const QUIET_LIMIT: Duration = Duration::from_secs(300);

/// 任せているあいだ true
static RUNNING: AtomicBool = AtomicBool::new(false);

/// 止めてと言われたら true
static STOP: AtomicBool = AtomicBool::new(false);

/// 任せている作業（状態のひとことに出す）
static DOING: Mutex<String> = Mutex::new(String::new());

pub fn is_running() -> bool {
    RUNNING.load(Ordering::Relaxed)
}

/// 任せている作業の、状態のひとこと（`messages::show_state` が、ほかのことが終わっても「作業中」に戻すときに使う）
pub fn doing() -> String {
    DOING.lock().map(|d| d.clone()).unwrap_or_default()
}

/// 任せているのをやめる（NEMU. のクリック、タスクトレイの「AI を止める」）
pub fn stop() {
    if is_running() {
        STOP.store(true, Ordering::Relaxed);
    }
}

/// AI に `task` を任せる。ほかの操作を演じている途中なら何もせず false を返す。
/// `notify` が true なら（チャットの頭脳が `use_pc` で任せたとき。`memory.rs`）、結果は「！」で知らせる。false なら（タスクトレイから）すぐ吹き出しで言う
pub fn start(app: &AppHandle, brain: Brain, task: &str, notify: bool) -> bool {
    start_as(app, brain, task, task, notify)
}

/// `start` と同じ。作業の一覧（`tasks.rs`）には、AI に渡す `task` ではなく `title`（使う人が頼んだこと）を残す（続きを頼むとき）
pub fn start_as(app: &AppHandle, brain: Brain, task: &str, title: &str, notify: bool) -> bool {
    let Some(performer) = Performer::begin(app) else {
        perform::say(app, "いま操作しているところだよ", Emotion::Relaxed);
        return false;
    };
    RUNNING.store(true, Ordering::Relaxed);
    STOP.store(false, Ordering::Relaxed);
    let task = task.to_string();
    let app = app.clone();
    let doing = format!("AI に任せた作業：{title}");
    if let Ok(mut d) = DOING.lock() {
        *d = doing.clone();
    }
    show_state(&app, AgentState::Working, Some(&doing));
    // 頼みごとを残す（NEMU. が途中で終わっても、次の起動で続けられるように。`tasks.rs`）
    let id = crate::tasks::begin(&app, title, brain);
    std::thread::spawn(move || {
        let result = run(&performer, brain, &task);
        hand::disconnect();
        RUNNING.store(false, Ordering::Relaxed);
        let stopped = STOP.load(Ordering::Relaxed);
        let state = match &result {
            _ if stopped && preview::taken_over() => TaskState::TakenOver,
            _ if stopped => TaskState::Stopped,
            Ok(_) => TaskState::Done,
            Err(_) => TaskState::Trouble,
        };
        let said = match &result {
            Ok(answer) => answer.as_str(),
            Err(e) => e.as_str(),
        };
        let forgotten = crate::tasks::finish(&app, id, state, said);
        match &result {
            _ if stopped => show_state(&app, AgentState::Idle, None),
            Ok(_) => show_state(&app, AgentState::Done, Some("任された作業ができたよ")),
            Err(e) => show_state(&app, AgentState::Trouble, Some(e)),
        }
        let (line, emotion) = match result {
            Ok(answer) => (answer, Emotion::Happy),
            Err(e) => (format!("うまくいかなかった…（{e}）"), Emotion::Sad),
        };
        if forgotten {
            // 操作している途中に「忘れて」と言われた作業は、答えも「！」やチャットの記録に残さない
        } else if notify && !STOP.load(Ordering::Relaxed) {
            // 使う人はほかのことをしているかもしれないので、「！」で知らせて、クリックされたら話す
            drop(performer);
            crate::tasks::notify(&app, &line);
        } else {
            performer.say(&crate::chat::bubble_text(&line), emotion);
            crate::chat::add_to_history(&app, &line);
        }
    });
    true
}

fn run(performer: &Performer, brain: Brain, task: &str) -> Result<String, String> {
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    remove_old_logs();
    let log_path = crate::folder::logs()?.join(format!("nemu-ai-{stamp}.log"));
    let mut log = Log::create(&log_path)?;
    log.write("task", &format!("{} {task}", brain.label()));

    performer.say(&format!("{}といっしょにやるね", brain.label()), Emotion::Happy);
    // はじめはどのウィンドウも選ばない。AI が list_windows で、頼みごとに合うアプリを選ぶ（#187）。
    // 専用の Chrome は、AI が選んだときに開く（Web がいらない頼みごとで Chrome を開かないように）
    let mut screen = Screen::new()?;
    let _preview = preview::start(performer.app(), None);
    behind(performer);

    let url = hand::serve()?;
    let (jobs, inbox) = channel::<Request>();
    hand::connect(jobs);
    // CLI の出力と設定ファイルを置くフォルダ（作業するのは `folder::work`）
    let work = crate::folder::logs()?.join(format!("nemu-ai-{stamp}"));
    std::fs::create_dir_all(&work).map_err(|e| e.to_string())?;
    let mut child = launch(brain, &url, task, &work, confirm::full_access(performer.app()))?;
    log.write("ai_started", "");
    performer.say("考えるね…", Emotion::Relaxed);

    let since = Instant::now();
    // AI が最後に何かしたとき（道具を使い終わったとき、または出力が増えたとき。使う人への確認を待つあいだは数えない）。
    // シェルやコネクタだけで作業していても、出力が増えていれば止めない
    let mut heard = Instant::now();
    let mut output_size = 0;
    loop {
        let size = output_len(&work);
        if size != output_size {
            output_size = size;
            heard = Instant::now();
        }
        if STOP.load(Ordering::Relaxed) {
            kill_tree(&mut child);
            log.write("stopped", "");
            log.append_file("ai_stderr", &work.join("stderr.txt"));
            if preview::taken_over() {
                // 「NEMU.」の仮想デスクトップに移していたら、使う人の画面に戻して前に出す
                screen.hand_over();
                return Ok("ここからはおまかせするね".into());
            }
            return Ok("止めたよ".into());
        }
        if heard.elapsed() > QUIET_LIMIT {
            kill_tree(&mut child);
            log.write("timeout", "");
            log.append_file("ai_stderr", &work.join("stderr.txt"));
            return Err("AI がしばらく何もしなくなったので、やめた".into());
        }
        match inbox.recv_timeout(Duration::from_millis(200)) {
            Ok(request) => {
                serve(performer, &mut screen, &mut log, request);
                heard = Instant::now();
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => return Err("NEMU.の手のパーツがつながらなくなった".into()),
        }
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            log.write("ai_finished", &format!("{status} {} s", since.elapsed().as_secs()));
            log.append_file("ai_stderr", &work.join("stderr.txt"));
            return answer(brain, task, &work, status.success());
        }
    }
}

/// 道具の呼び出し1つを行い、ログに残して、呼んだ側（AI か、手動のデバッグ画面）に返す
fn serve(performer: &Performer, screen: &mut Screen, log: &mut Log, (job, reply): Request) {
    let started = Instant::now();
    let (name, result) = act(performer, screen, job);
    log.write(
        name,
        &format!(
            "{} ms {}",
            started.elapsed().as_millis(),
            match &result {
                Ok(text) => first_line(&hand::without_image(text)),
                Err(e) => format!("error: {e}"),
            }
        ),
    );
    if let Ok(text) = &result {
        // 画像（see の JPEG）はログに残さない。AI に返した文だけ残す
        log.detail(&hand::without_image(text));
    }
    crate::tasks::step(&format!("{name} {}", result.as_deref().map(|text| first_line(&hand::without_image(text))).unwrap_or_else(|e| format!("error: {e}"))));
    let _ = reply.send(result);
}

/// デバッグ用：AI の CLI を起動せずに、AI の代わりに人がデバッグ用の画面から道具を呼ぶ（`hand::call`）。
/// 道具は AI に任せたときと同じところ（`act`）で行い、NEMU. も同じように演じる。止めるまで（`stop`）続ける。
/// ほかの操作を演じている途中なら Err
pub fn start_manual(app: &AppHandle) -> Result<(), String> {
    let Some(performer) = Performer::begin(app) else {
        return Err("いまほかの操作をしているところ".into());
    };
    RUNNING.store(true, Ordering::Relaxed);
    STOP.store(false, Ordering::Relaxed);
    let doing = "AI の代わりに操作する（デバッグ）".to_string();
    if let Ok(mut d) = DOING.lock() {
        *d = doing.clone();
    }
    show_state(app, AgentState::Working, Some(&doing));
    let app = app.clone();
    std::thread::spawn(move || {
        let result = run_manual(&performer);
        hand::disconnect();
        RUNNING.store(false, Ordering::Relaxed);
        show_state(&app, AgentState::Idle, None);
        match result {
            Ok(()) => performer.say("AI の代わりの操作を終えたよ", Emotion::Relaxed),
            Err(e) => performer.say(&format!("うまくいかなかった…（{e}）"), Emotion::Sad),
        }
    });
    Ok(())
}

/// デバッグ用の画面の「始める」
#[tauri::command]
pub fn ai_manual_start(app: AppHandle) -> Result<(), String> {
    start_manual(&app)
}

/// デバッグ用の画面の「終える」（AI に任せているときも止める）
#[tauri::command]
pub fn ai_manual_stop() {
    stop();
}

/// デバッグ用の画面から呼んだ道具の返事。`image` は `see` の画像（JPEG の base64）
#[derive(serde::Serialize)]
pub struct ManualAnswer {
    text: String,
    image: Option<String>,
}

/// デバッグ用の画面から、AI の代わりに道具 `name` を引数 `args`（AI が送るのと同じ JSON）で呼ぶ
#[tauri::command]
pub async fn ai_manual_call(name: String, args: serde_json::Value) -> Result<ManualAnswer, String> {
    let (text, image) = hand::call(&name, args).await?;
    Ok(ManualAnswer { text, image })
}

fn run_manual(performer: &Performer) -> Result<(), String> {
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    remove_old_logs();
    let mut log = Log::create(&crate::folder::logs()?.join(format!("nemu-ai-{stamp}.log")))?;
    log.write("task", "手動（AI の代わりに人が道具を呼ぶ）");
    let mut screen = Screen::new()?;
    let _preview = preview::start(performer.app(), None);
    behind(performer);
    let (jobs, inbox) = channel::<Request>();
    hand::connect(jobs);
    loop {
        if STOP.load(Ordering::Relaxed) {
            log.write("stopped", "");
            if preview::taken_over() {
                screen.hand_over();
            }
            return Ok(());
        }
        match inbox.recv_timeout(Duration::from_millis(200)) {
            Ok(request) => serve(performer, &mut screen, &mut log, request),
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => return Err("NEMU.の手のパーツがつながらなくなった".into()),
        }
    }
}

/// 止めてと言われていたら Err。押す・打つ・開くの直前に見て、止めたあとに1手進まないようにする
fn not_stopped() -> Result<(), String> {
    if STOP.load(Ordering::Relaxed) {
        Err("止められたので、しなかった".into())
    } else {
        Ok(())
    }
}

/// AI の CLI を、CLI が起動したもの（シェル・MCP サーバーなど）ごと止める
pub fn kill_tree(child: &mut Child) {
    #[cfg(windows)]
    {
        use std::process::{Command, Stdio};
        let _ = crate::chrome::hidden(Command::new("taskkill"))
            .args(["/PID", &child.id().to_string(), "/T", "/F"])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
    let _ = child.kill();
    let _ = child.wait();
}

fn first_line(text: &str) -> String {
    clip(text.lines().next().unwrap_or(""), 100)
}

fn clip(text: &str, max: usize) -> String {
    let mut out: String = text.chars().take(max).collect();
    if text.chars().count() > max {
        out.push('…');
    }
    out
}

/// 道具の呼び出しと時間のログ。時刻は任せはじめてからのミリ秒
struct Log {
    file: File,
    since: Instant,
}

impl Log {
    fn create(path: &Path) -> Result<Self, String> {
        Ok(Self {
            file: std::fs::OpenOptions::new()
                .create(true)
                .append(true)
                .open(path)
                .map_err(|e| format!("ログを作れなかった: {e}"))?,
            since: Instant::now(),
        })
    }

    fn write(&mut self, event: &str, detail: &str) {
        let _ = writeln!(self.file, "{} ms {event} {detail}", self.since.elapsed().as_millis());
        let _ = self.file.flush();
    }

    /// AI に返した文（画面の一覧）を、字下げして残す。AI がなぜその操作を選んだかを、あとで見られるように
    fn detail(&mut self, text: &str) {
        for line in text.lines() {
            let _ = writeln!(self.file, "    {line}");
        }
        let _ = self.file.flush();
    }

    /// ファイルの中身を、見出しをつけて最後に足す
    fn append_file(&mut self, event: &str, path: &Path) {
        self.write(event, "");
        if let Ok(text) = std::fs::read_to_string(path) {
            self.detail(&text);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn log_keeps_text_without_image() {
        let packed = hand::pack_image(&[0xff, 0xd8, 0xff], "いまのウィンドウの画像");
        let text = hand::without_image(&packed);
        assert!(text.contains("いまのウィンドウの画像"));
        assert!(!text.contains("/9j/"), "base64 の画像がログに残っている: {text}");
        assert_eq!(hand::without_image("ふつうの返事"), "ふつうの返事");
    }
}
