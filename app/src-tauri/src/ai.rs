//! AI に任せる（#14）：AI（使う人のサブスクの Claude Code か Codex）に頼みごとを渡し、
//! AI がNEMU.の手のパーツ（`hand.rs`）で画面を読んで次の操作を決め、続けて送る。送られた操作は、NEMU. が体で演じてから本当に行う。
//!
//! 流れ：NEMU.の手のパーツの MCP サーバーを立てる → `claude -p` か `codex exec` を起動する →
//! AI が道具を呼ぶたびに、このスレッドでウィンドウを選ぶ・画面を読む・操作する → AI が終わったら、答えを NEMU. が言う。
//! 押す前に使う人の承認は取らない（フルアクセスモードをオフにすると、取り消せない操作の前だけ聞く。`confirm.rs`）。
//! AI は nemu の道具のほかに、CLI の組みこみの道具（シェルなど）と使う人のコネクタも使える。画面の操作は nemu の道具でさせ、NEMU. が演じる。
//! 止めたいときは NEMU. をクリックするか、トレイの「AI を止める」、作業中の画面の「代わりにやる」。
//! 裏操作モード（#187、はじめはオン）や NEMU. が見えないときは、本物のマウス・キーボードを使わずに裏で操作し（`screen.rs`）、
//! NEMU. はその場で透明なパネルを指で押す。裏操作モードがオフなら、NEMU. が全身で動いて、本物のマウスで押す。
//! はじめはどのウィンドウも選ばず、AI が `list_windows` で頼みごとに合うアプリを選ぶ（なければ `open_app` で開く。設定画面の
//! 「触らせないアプリ」は除く）。専用の Chrome は、AI が 0 番を選んだときに開く。
//! 道具の呼び出しと時間と、AI に返した画面の一覧は、NEMU. 専用フォルダ（`folder.rs`）の `logs\nemu-ai-<時刻>.log` に残す（#36 の「かかった時間」を測るため）。
//! AI は NEMU. 専用フォルダの `work` で動く（AI が作ったファイルはそこに残る）。
//! AI の CLI のエラー出力は、終わったあとに同じファイルの最後に足す。

use std::fs::File;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::sync::mpsc::{channel, RecvTimeoutError};
use std::time::{Duration, Instant};

use tauri::AppHandle;

use crate::chrome::{hidden, Chrome};
use crate::confirm;
use crate::hand::{self, Job, Request};
use crate::messages::{show_state, AgentState, Emotion, ScrollDirection};
use crate::perform::{self, Performer};
use crate::preview;
use crate::tasks::TaskState;
use crate::screen::{Done, Item, Screen, Wheel};

/// どの AI に任せるか（どちらも、使う人が自分のアカウントでログインしておく）
#[derive(Debug, Clone, Copy, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Brain {
    Claude,
    Codex,
}

impl Brain {
    fn label(self) -> &'static str {
        match self {
            Brain::Claude => "Claude Code",
            Brain::Codex => "Codex",
        }
    }
}

/// トレイから頼める、決まった頼みごと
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

/// 任せているのをやめる（NEMU. のクリック、トレイの「AI を止める」）
pub fn stop() {
    if is_running() {
        STOP.store(true, Ordering::Relaxed);
    }
}

/// AI に `task` を任せる。ほかの操作を演じている途中なら何もせず false を返す。
/// `notify` が true なら（チャットの頭脳が `use_pc` で任せたとき。`memory.rs`）、結果は「！」で知らせる。false なら（トレイから）すぐ吹き出しで言う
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
        crate::tasks::finish(&app, id, state, said);
        match &result {
            _ if stopped => show_state(&app, AgentState::Idle, None),
            Ok(_) => show_state(&app, AgentState::Done, Some("任された作業ができたよ")),
            Err(e) => show_state(&app, AgentState::Trouble, Some(e)),
        }
        let (line, emotion) = match result {
            Ok(answer) => (answer, Emotion::Happy),
            Err(e) => (format!("うまくいかなかった…（{e}）"), Emotion::Sad),
        };
        if notify && !STOP.load(Ordering::Relaxed) {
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
            Ok((job, reply)) => {
                let started = Instant::now();
                let (name, result) = act(performer, &mut screen, job);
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

/// 道具の呼び出し1つを行う。返すのは、ログに書く名前と、AI への返事（操作のあとの画面の一覧）
fn act(performer: &Performer, screen: &mut Screen, job: Job) -> (&'static str, Result<String, String>) {
    let behind = behind(performer);
    match job {
        Job::Windows => ("list_windows", list_windows(performer, screen)),
        Job::ClickStart => (
            "click_start",
            (|| {
                if behind {
                    return Err("実際にスタートを押すには、裏操作モードをオフにして NEMU. を表示してね".into());
                }
                let blocked = confirm::blocked_apps(performer.app());
                let at = screen.start_button(&blocked)?;
                performer.press(at, true, || {
                    // 歩いているあいだに止められたら、押さない
                    not_stopped()?;
                    screen.click_start(at, &blocked)
                })?;
                Ok(format!("スタートボタンを押した。\n{}", look(screen)?))
            })(),
        ),
        Job::Read { window } => (
            "read_screen",
            match window {
                Some(0) => open_chrome(screen),
                Some(id) => screen.switch(id, &confirm::blocked_apps(performer.app())),
                None => Ok(()),
            }
            .and_then(|_| look(screen)),
        ),
        Job::OpenApp { name, say } => (
            "open_app",
            not_stopped().and_then(|_| {
                speak(performer, say);
                screen
                    .open_app(&name, &confirm::blocked_apps(performer.app()))
                    .and_then(|opened| Ok(format!("開いた：{opened}\n{}", look_settled(screen, "")?)))
            }),
        ),
        Job::FindFiles { query, folder } => ("find_files", find_files(performer, &query, folder.as_deref())),
        Job::OpenFiles { paths, app, say } => (
            "open_files",
            {
                let paths: Vec<std::path::PathBuf> = paths.iter().map(std::path::PathBuf::from).collect();
                if let Some(missing) = paths.iter().find(|p| !p.exists()) {
                    Err(format!("「{}」が見つからない。find_files で探して", missing.display()))
                } else if let Err(e) = not_stopped() {
                    Err(e)
                } else {
                    speak(performer, say);
                    let files = crate::screen::media_files(&paths);
                    screen
                        .open_files(&files, app.as_deref(), &confirm::blocked_apps(performer.app()))
                        .and_then(|opened| {
                            settle(1500);
                            let after = if screen.title().is_empty() { String::new() } else { look_settled(screen, "")? };
                            Ok(format!("{opened}。\n{after}"))
                        })
                }
            },
        ),
        Job::Key { key, say } => (
            "press_key",
            crate::screen::parse_key(&key).and_then(|spec| {
                not_stopped()?;
                speak(performer, say);
                let before = screen.title();
                // 全身で動くときは、本物のキーボードで押す。その場でポチと押す動きをする
                if !behind {
                    perform::tap(performer.app());
                }
                if let Done::NeedsMouse = screen.press_key(&spec, !behind)? {
                    return Ok(format!("「{key}」は{NO_MOUSE}\n{}", look(screen)?));
                }
                settle(300);
                let after = if screen.title().is_empty() { String::new() } else { look_settled(screen, &before)? };
                Ok(format!("「{key}」を押した。\n{after}"))
            }),
        ),
        // 共通の権限判定で決め、聞くものは使う人に聞く（`policy.rs`）。答えは Claude Code の permission prompt の形
        Job::Approve { tool, input } => (
            "approve",
            Ok({
                let text = input.to_string();
                let action = crate::policy::Action::Tool { name: &tool, input: &text };
                let ok = crate::policy::allowed(performer.app(), &action, AgentState::Working, || STOP.load(Ordering::Relaxed));
                if ok {
                    serde_json::json!({ "behavior": "allow", "updatedInput": input })
                } else {
                    serde_json::json!({ "behavior": "deny", "message": "使う人の OK が出なかった。この道具を使わずにできることがなければ、ここでやめて、そう答える。" })
                }
                .to_string()
            }),
        ),
        Job::See => (
            "see",
            screen.see().map(|(jpeg, width, height)| {
                hand::pack_image(
                    &jpeg,
                    &format!(
                        "いまのウィンドウの画像（幅 {width}・高さ {height}）。click_at の x・y は、この画像の左上からのピクセルで入れる。\n"
                    ),
                )
            }),
        ),
        Job::ClickAt { x, y, kind, irreversible, say } => (
            "click_at",
            screen.shot_point(x, y).and_then(|at| {
                if !press_ok(performer, "", irreversible, "ここを押していい？")
                {
                    return Ok(format!("使う人の OK が出なかったので、({x}, {y}) は押さなかった。押さずにできることがなければ、ここでやめて、そう答える。\n{}", look(screen)?));
                }
                not_stopped()?;
                speak(performer, say);
                let before = screen.title();
                if behind {
                    if let Done::NeedsMouse = screen.click_quietly(at, kind)? {
                        return Ok(format!("({x}, {y}) は{NO_MOUSE}\n{}", look(screen)?));
                    }
                } else {
                    performer.press(at, true, || {
                        // 歩いているあいだに止められたら、押さない
                        not_stopped()?;
                        match screen.click_with_mouse_as(at, kind) {
                            Ok(()) => Ok(()),
                            // 本物のマウスで押せなければ、裏で押す。裏でも届かなければ、押せなかったと返す
                            Err(error) => match screen.click_quietly(at, kind)? {
                                Done::Quietly | Done::Added => Ok(()),
                                Done::NeedsMouse => Err(error),
                            },
                        }
                    })?;
                }
                settle(500);
                Ok(format!(
                    "({x}, {y}) を押した。押せたかは see で確かめる。\n{}",
                    look_after_action(performer, screen, &before)?
                ))
            }),
        ),
        Job::TypeHere { text, submit, irreversible, say } => (
            "type_here",
            {
                speak(performer, say);
                let declined = submit
                    && !press_ok(performer, "", irreversible, &format!("「{}」を送っていい？", clip(&text, 20)));
                let before = screen.title();
                let typed = not_stopped().and_then(|_| {
                    if behind {
                        return screen.type_here(&text, submit && !declined, false);
                    }
                    performer.type_text(&text, None, || screen.type_here(&text, false, true).map(|_| ()))?;
                    if submit && !declined {
                        // 打つ動きのあいだに止められたら、Enter は押さない
                        not_stopped()?;
                        screen.press_enter_with_keyboard()?;
                    }
                    Ok(Done::Quietly)
                });
                typed.and_then(|done| {
                    if done == Done::NeedsMouse {
                        return Ok(format!("文字を入れるのは{NO_MOUSE}\n{}", look(screen)?));
                    }
                    settle(300);
                    let after = look_after_action(performer, screen, &before)?;
                    Ok(if declined {
                        format!("「{text}」を入れたが、使う人の OK が出なかったので Enter は押さなかった。ここでやめて、そう答える。\n{after}")
                    } else {
                        format!("「{text}」を入れた{}。入ったかは see で確かめる。\n{after}", if submit { "（Enter も押した）" } else { "" })
                    })
                })
            },
        ),
        Job::Click { id, irreversible, say } => (
            "click",
            screen.locate(id).and_then(|item| {
                // 取り消せない操作なら、押す前に使う人に聞く（#164）
                if !press_ok(performer, &item.name, irreversible, &format!("「{}」を押していい？", clip(&item.name, 20)))
                {
                    return Ok(format!(
                        "使う人の OK が出なかったので、{} 「{}」は押さなかった。押さずにできることがなければ、ここでやめて、そう答える。\n{}",
                        item.kind,
                        item.name,
                        look(screen)?
                    ));
                }
                not_stopped()?;
                speak(performer, say);
                let before = screen.title();
                if behind {
                    if let Done::NeedsMouse = screen.press(id)? {
                        return Ok(format!("{} 「{}」は{NO_MOUSE}\n{}", item.kind, item.name, look(screen)?));
                    }
                } else {
                    // 全身で動くときは、手が届いたところで本物のマウスで押す。
                    // 押せなければ（ほかのウィンドウが重なっているなど）、本物のマウスを使わずに押す
                    performer.press(item.at, true, || {
                        // 歩いているあいだに止められたら、押さない
                        not_stopped()?;
                        if screen.click_with_mouse(item.at).is_ok() {
                            return Ok(());
                        }
                        match screen.press(id)? {
                            Done::Quietly | Done::Added => Ok(()),
                            Done::NeedsMouse => Err(format!("「{}」を押せなかった（ほかのウィンドウが重なっている）", item.name)),
                        }
                    })?;
                }
                settle(300);
                Ok(format!("{} 「{}」を押した。\n{}", item.kind, item.name, look_after_action(performer, screen, &before)?))
            }),
        ),
        Job::Type {
            id,
            text,
            submit,
            irreversible,
            say,
        } => (
            "type_text",
            screen.locate(id).and_then(|item| {
                not_stopped()?;
                speak(performer, say);
                // 全身で動くときは、打つ動きのあいだに Unicode のキー入力で入れる。
                // Enter は動きが終わってから押す（先にページが変わらないようにする）。
                // 長い文・複数行の文が入っていたら、消さずにカーソルの位置に足す（Done::Added）
                let added = std::cell::Cell::new(false);
                if behind {
                    match screen.type_into(id, &text)? {
                        Done::NeedsMouse => {
                            return Ok(format!("{} 「{}」に文字を入れるのは{NO_MOUSE}\n{}", item.kind, item.name, look(screen)?));
                        }
                        done => added.set(done == Done::Added),
                    }
                } else {
                    performer.type_text(&text, Some(item.at), || {
                        // 歩いているあいだに止められたら、打たない
                        not_stopped()?;
                        added.set(screen.type_with_keyboard(id, &text)?);
                        Ok(())
                    })?;
                }
                // Enter で送ってしまう（取り消せない）なら、Enter の前に使う人に聞く（#164）
                let declined = submit
                    && !press_ok(performer, &item.name, irreversible, &format!("「{}」を送っていい？", clip(&text, 20)));
                if declined {
                    return Ok(format!(
                        "「{text}」を入れたが、使う人の OK が出なかったので Enter は押さなかった。ここでやめて、そう答える。\n{}",
                        look(screen)?
                    ));
                }
                let after = if submit {
                    // 打つ動きのあいだに止められたら、Enter は押さない
                    not_stopped()?;
                    let before = screen.title();
                    if !behind {
                        screen.press_enter_with_keyboard()?;
                    } else if let Done::NeedsMouse = screen.submit(id, &text)? {
                        return Ok(format!("「{text}」を入れたが、Enter を押すのは{NO_MOUSE}\n{}", look(screen)?));
                    }
                    settle(300);
                    look_settled(screen, &before)?
                } else {
                    look(screen)?
                };
                Ok(format!(
                    "「{text}」を入れた{}{}。\n{after}",
                    if added.get() { "（長い文が入っていたので、消さずにカーソルの位置に足した）" } else { "" },
                    if submit { "（Enter も押した）" } else { "" },
                ))
            }),
        ),
        Job::Scroll { down, say } => {
            let (direction, wheel) = if down {
                (ScrollDirection::Down, Wheel::Down)
            } else {
                (ScrollDirection::Up, Wheel::Up)
            };
            speak(performer, say);
            let before = screen.title();
            let scrolled = if behind {
                screen.scroll(wheel).map(|done| matches!(done, Done::Quietly))
            } else {
                // 全身で動くときは、本物のホイールでスクロールする。できなければ、本物のマウスを使わずに
                performer
                    .scroll(direction, || {
                        if screen.scroll_with_mouse(wheel).is_ok() {
                            return Ok(());
                        }
                        match screen.scroll(wheel)? {
                            Done::Quietly | Done::Added => Ok(()),
                            Done::NeedsMouse => Err("スクロールできなかった（ほかのウィンドウが重なっている）".into()),
                        }
                    })
                    .map(|_| true)
            };
            (
                "scroll",
                scrolled.and_then(|scrolled| {
                    if !scrolled {
                        return Ok(format!("スクロールは{NO_MOUSE}\n{}", look(screen)?));
                    }
                    Ok(format!("スクロールした。\n{}", look_settled(screen, &before)?))
                }),
            )
        }
    }
}

/// 裏で操作しているときに、本物のマウス・キーボードが要るものを頼まれたら AI に返すことば
const NO_MOUSE: &str = "本物のマウス・キーボードがないとできないが、いまは裏で操作している（裏操作モードか、NEMU. が見えていない）ので、しなかった。ほかのやり方を探すか、できなければここでやめて、そう答える。";

/// 裏で操作するか（#187）：裏操作モードのとき、NEMU. を隠しているとき、全画面のアプリが前にあって NEMU. が見えないとき。
/// 裏で操作するあいだは、NEMU. がその場で透明なパネルを指で押し、作業中の画面を出す。
/// そうでなければ、NEMU. が全身で動いて、本物のマウスで押す
fn behind(performer: &Performer) -> bool {
    let on = confirm::background(performer.app())
        || crate::tray::nemu_hidden()
        || crate::screen::fullscreen_app_running();
    performer.panel(on);
    preview::show(on);
    on
}

/// 0 番（NEMU. 専用の Chrome）を選んだ：まだ開いていなければ開いて、DevTools Protocol でつなぎ、これから Chrome を操作する
fn open_chrome(screen: &mut Screen) -> Result<(), String> {
    if !screen.has_chrome() {
        // DevTools Protocol でつなぐ。つなげなければ、UI Automation と本物のマウスで操作する
        let (chrome, cdp) = Chrome::open_for_ai()?;
        screen.set_chrome(chrome.pid());
        if let Some(cdp) = cdp {
            preview::use_cdp(cdp.another());
            screen.use_cdp(cdp);
        }
    }
    screen.use_chrome()
}

/// AI に返す、ウィンドウの一覧
fn list_windows(performer: &Performer, screen: &mut Screen) -> Result<String, String> {
    let windows = screen.windows(&confirm::blocked_apps(performer.app()))?;
    let mut text = String::from("ウィンドウの一覧（read_screen の window に番号を入れると切りかえる）：\n");
    for w in windows {
        text.push_str(&format!(
            "{} {} \"{}\"{}\n",
            w.id,
            w.app,
            w.title,
            if w.nemu_chrome {
                "（NEMU. の Chrome）"
            } else if w.minimized {
                "（最小化。選ぶと元の大きさに戻る）"
            } else {
                ""
            }
        ));
    }
    text.push_str("頼まれたアプリが一覧になければ、open_app で開く。\n");
    Ok(text)
}

/// `target`（押す先の名前）を押す・送ってよいか。共通の権限判定（`policy.rs`）で決め、聞くものは `question` で聞く（#164）
fn press_ok(performer: &Performer, target: &str, declared: bool, question: &str) -> bool {
    let action = crate::policy::Action::Press { target, declared, question };
    crate::policy::allowed(performer.app(), &action, AgentState::Working, || STOP.load(Ordering::Relaxed))
}

/// 画面を読んで、AI に返す一覧にする
fn look(screen: &mut Screen) -> Result<String, String> {
    let items = screen.read()?;
    let title = screen.title();
    preview::set_target(&title, &screen.app_name(), screen.on_nemu_chrome());
    Ok(describe(&title, &items) + &sound(screen))
}

fn look_after_action(performer: &Performer, screen: &mut Screen, before: &str) -> Result<String, String> {
    if screen.launcher_active() && !screen.refresh_start_search(&confirm::blocked_apps(performer.app()))? {
        return list_windows(performer, screen);
    }
    look_settled(screen, before)
}

/// 音を出すアプリなら、いま鳴っているかの1行（音楽をかけたあとに、本当に鳴ったかを AI が確かめるため）
fn sound(screen: &Screen) -> String {
    match screen.sound() {
        Some(true) => "音：このアプリからいま音が出ている\n".into(),
        Some(false) => "音：このアプリからいま音は出ていない\n".into(),
        None => String::new(),
    }
}

/// ファイルを探して、AI に返す一覧にする
fn find_files(performer: &Performer, query: &str, folder: Option<&str>) -> Result<String, String> {
    use tauri::Manager;
    let roots: Vec<std::path::PathBuf> = match folder.map(str::trim).filter(|f| !f.is_empty()) {
        Some(folder) => vec![std::path::PathBuf::from(folder)],
        None => {
            let path = performer.app().path();
            [path.audio_dir(), path.video_dir(), path.desktop_dir(), path.document_dir(), path.download_dir()]
                .into_iter()
                .flatten()
                .collect()
        }
    };
    let found = crate::screen::find_files(&roots, query, 30);
    if found.is_empty() {
        return Ok(format!("「{query}」は見つからなかった（探したところ：{}）", roots.iter().map(|r| r.display().to_string()).collect::<Vec<_>>().join("、")));
    }
    let mut text = format!("「{query}」で見つかったもの：\n");
    for path in found {
        text.push_str(&format!("{}{}\n", path.display(), if path.is_dir() { "（フォルダ）" } else { "" }));
    }
    Ok(text)
}

/// ページが変わりきるまで待ってから読む。ページの中のものが1つ以上あり、しばらく変わらなくなるまで（長くても SETTLE_LIMIT）。
/// 読み込み中の一覧を返すと、AI が結果が見えていないと思って、いらないスクロールや読み直しをするため。
/// 変わらない時間は、ページが移ったとき（操作の前の `before` からタイトルが変わったとき）は SETTLE_QUIET_MOVED、ほかは SETTLE_QUIET。
/// 実機で、ページが移ったあとは、画面に出てから UI Automation の一覧に入るまで 1 秒以上遅れることがあった
fn look_settled(screen: &mut Screen, before: &str) -> Result<String, String> {
    let until = Instant::now() + SETTLE_LIMIT;
    let mut title = screen.title();
    let mut items = screen.read()?;
    let mut quiet_since = Instant::now();
    loop {
        let quiet = if title == before { SETTLE_QUIET } else { SETTLE_QUIET_MOVED };
        // Chrome ではページの中のものが出るまで待つ。ほかのアプリはページがないので、変わらなくなるまでだけ待つ
        let loaded = !screen.on_nemu_chrome() || items.iter().any(|i| i.in_page);
        let ready = loaded && quiet_since.elapsed() >= quiet;
        if ready || Instant::now() >= until {
            break;
        }
        settle(250);
        let next_title = screen.title();
        let next = screen.read()?;
        if next_title != title || page_part(&next, screen.on_nemu_chrome()) != page_part(&items, screen.on_nemu_chrome()) {
            quiet_since = Instant::now();
        }
        title = next_title;
        items = next;
    }
    preview::set_target(&title, &screen.app_name(), screen.on_nemu_chrome());
    Ok(describe(&title, &items) + &sound(screen))
}

/// 落ち着いたかを比べるところ：ページの中のものの種類・名前・文字だけ。
/// Chrome 自身のもの（タブの名前に「メモリ使用量 - 121 MB」が入るなど）と、位置（画像が読み込まれてずれる）は比べない
fn page_part(items: &[Item], chrome: bool) -> Vec<(&str, &str, Option<&str>)> {
    items
        .iter()
        .filter(|i| i.in_page || !chrome)
        .map(|i| (i.kind, i.name.as_str(), i.value.as_deref()))
        .collect()
}

/// ページが変わらないまま、この長さがたったら落ち着いたとする
const SETTLE_QUIET: Duration = Duration::from_millis(1000);
/// ページが移ったときは、変わらないまま、この長さがたったら落ち着いたとする
const SETTLE_QUIET_MOVED: Duration = Duration::from_millis(2000);
/// ページが変わりきるのを待つ長さの上限
const SETTLE_LIMIT: Duration = Duration::from_secs(6);

/// AI が操作といっしょに頼んだセリフを言う
fn speak(performer: &Performer, say: Option<String>) {
    if let Some(text) = say.filter(|t| !t.trim().is_empty()) {
        performer.say(&clip(&text, 30), Emotion::Happy);
    }
}

/// 画面が変わるのを少し待つ
fn settle(ms: u64) {
    std::thread::sleep(Duration::from_millis(ms));
}

/// AI に返す、画面の一覧（1行に1つ）
fn describe(title: &str, items: &[Item]) -> String {
    let mut text = format!("いまの画面: {title}\n");
    for item in items {
        text.push_str(&format!("{} {} \"{}\"", item.id, item.kind, item.name));
        if let Some(value) = &item.value {
            text.push_str(&format!(" 入っている文字=\"{value}\""));
        }
        text.push('\n');
    }
    if items.is_empty() {
        text.push_str("（押せるものが見つからない。読み込み中かもしれないので、read_screen で読み直して）\n");
    }
    text
}

/// AI に渡す頼み方
fn prompt(task: &str) -> String {
    format!(
        "あなたは NEMU.。使う人のデスクトップに住んでいるキャラクターで、使う人のかわりにパソコンを操作する。\n\
         画面の操作（ウィンドウを選ぶ・押す・文字を入れる・キーを押す・スクロール・アプリやファイルを開く）は、nemu の道具（list_windows・open_app・read_screen・see・click・click_at・type_text・type_here・press_key・scroll・find_files・open_files）で行う。NEMU. がその操作を体で演じて使う人に見せるので、画面でできることはシェルで済ませない。\n\
         調べもの・ファイルの準備のような画面のいらないことには、シェルやコネクタなど、ほかの道具も使ってよい。\n\
         \n\
         やること：{task}\n\
         \n\
         進め方：\n\
         - スタートから操作するよう頼まれたときは、最初に click_start でタスクバーのスタートボタンを押す。スタートメニューでアプリ名を type_here で打ち、検索結果のアプリをクリックする。開いたブラウザは list_windows と read_screen で選ぶ。\n\
         - それ以外は、最初に list_windows で開いているウィンドウを見て、やることに合うアプリのウィンドウを選び、read_screen の window に番号を入れて読む。\n\
         - やることに名前が出てくるアプリ（MusicBee・メモ帳など）は、そのアプリを使う。一覧になければ open_app で開く。\n\
         - 0 番の NEMU. 専用の Chrome は、Web のページを見る・操作するときだけ選ぶ（選ぶと開く）。アプリでできることに Chrome を使わない。\n\
         - 番号を選んで click・type_text・press_key・scroll で1つずつ操作する。どれも操作のあとの画面の一覧を返すので、それを見て次を決める（ふつうは読み直さなくてよい）。\n\
         - read_screen の一覧に、押したいもの・入れたいところが出てこないとき（画面を自分で描くアプリ：音楽プレーヤー・ゲーム・お絵かきアプリなど）は、see でウィンドウの画像を見て、click_at で画像の座標を押し、type_here で文字を入れる。押したあとは see で結果を確かめる。\n\
         - 画面の一覧に押すものがほとんど出てこないアプリ（音楽プレーヤーなど）は、press_key のキーでも操作できる。再生・一時停止・次の曲・前の曲・音量は、メディアキー（play_pause・next_track・prev_track・volume_up・volume_down）で、どのウィンドウからでも効く。\n\
         - 音楽をかける頼みで、曲・アルバム・アーティストの指定がなければ、すぐ press_key の play_pause を押す（いまの曲の続きが流れる）。\n\
         - 曲・アルバム・アーティストの指定があって、画面（一覧と see の画像）で選べないときは、find_files でそのフォルダかファイルを探し、open_files でプレーヤーに渡す。見つからなければ、play_pause で続きを流し、選べなかったことを答えに書く。\n\
         - 音を出すアプリは、画面の一覧の最後に「音：」の行が出る。音楽をかけたら、音が出ているかを確かめてから終わる。出ていなければ play_pause を1回押して、もう一度確かめる（押しすぎると止まるので、何度も押さない）。\n\
         - 探しているものが一覧にないときは、スクロールする前に read_screen で1回だけ読み直す（読み込みが遅れて、一覧にまだ出ていないことがある）。\n\
         - Chrome で検索するときや URL を開くときは、アドレスバー（textbox）に type_text で言葉か URL を入れて submit を true にする。\n\
         - 操作の say に、いまやることを短く（20 文字くらいで）入れると、NEMU. が使う人に言う。\n\
         - 送る・買う・注文する・消す・投稿する・払うなど、取り消せない操作をするときは、click・click_at・type_text・type_here の irreversible を true にする（設定によっては、NEMU. が使う人の OK をもらってから行う。OK が出なかったら、その操作はしない）。\n\
         - 終わったら、結果をやわらかい話し言葉で答える。"
    )
}

/// AI を起動する。頼み方は標準入力で渡す（引数で渡すと、日本語や記号の扱いが Windows で崩れやすいため）
/// `full` はフルアクセスモード：オンなら、どの道具も聞かずに使わせる。オフなら、nemu の道具と読むだけの道具だけ
/// （`claude -p` も `codex exec` も途中で使う人に聞けないので、ほかは使えない）
fn launch(brain: Brain, url: &str, task: &str, work: &Path, full: bool) -> Result<Child, String> {
    let out = File::create(work.join("out.txt")).map_err(|e| e.to_string())?;
    let err = File::create(work.join("stderr.txt")).map_err(|e| e.to_string())?;
    let mut command = match brain {
        Brain::Claude => {
            let exe = find(&["claude.exe", "claude.cmd"], &[home_bin("claude.exe")])
                .ok_or("Claude Code（claude）が見つからない。入れてログインしておいてね")?;
            let config = work.join("mcp.json");
            let json = serde_json::json!({ "mcpServers": { "nemu": { "type": "http", "url": url } } });
            std::fs::write(&config, json.to_string()).map_err(|e| e.to_string())?;
            let mut command = hidden(Command::new(exe));
            // nemu の道具を足す。使う人の MCP 設定と claude.ai のコネクタもそのまま読む（--strict-mcp-config を付けない）
            // 出力は1行ずつの JSON にする。作業が進むたびに out.txt が増えるので、シェルだけで作業していても止まっていないと分かる
            command.args(["-p", "--output-format", "stream-json", "--verbose", "--mcp-config"]);
            command.arg(&config);
            if full {
                command.args(["--permission-mode", "bypassPermissions"]);
            } else {
                // nemu の道具と読むだけの組みこみの道具は、前もって許可しておくので、操作のたびに聞かれない。
                // それ以外（シェル・ファイルの書きこみ・コネクタ）は、黙って断られずに NEMU. の approve を通して、共通の権限判定で決める（`policy.rs`）
                command.args(["--permission-prompt-tool", "mcp__nemu__approve"]);
                command.args([
                    "--allowedTools",
                    "mcp__nemu__list_windows,mcp__nemu__click_start,mcp__nemu__open_app,mcp__nemu__read_screen,mcp__nemu__click,mcp__nemu__type_text,mcp__nemu__press_key,mcp__nemu__scroll,mcp__nemu__find_files,mcp__nemu__open_files,mcp__nemu__see,mcp__nemu__click_at,mcp__nemu__type_here,Read,Glob,Grep,WebSearch,WebFetch",
                ]);
            }
            command
        }
        Brain::Codex => {
            let exe = find(&["codex.exe", "codex.cmd"], &codex_app())
                .ok_or("Codex（codex）が見つからない。入れてログインしておいてね")?;
            let mut command = hidden(Command::new(exe));
            // オフでも、作業フォルダの中の書きこみはチャットの Codex と同じく許す（`codex exec` は途中で使う人に聞けない）
            let sandbox = if full { "danger-full-access" } else { "workspace-write" };
            command.args(["exec", "--skip-git-repo-check", "--sandbox", sandbox, "--color", "never", "--ephemeral"]);
            // 使う人の config.toml（ほかの MCP サーバーなど）もそのまま読む
            // nemu の道具を、操作のたびに聞かずに使えるようにする（値は TOML として読めないので、そのまま文字として入る）
            command.args(["-c", &format!("mcp_servers.nemu.url={url}")]);
            command.args(["-c", "mcp_servers.nemu.default_tools_approval_mode=approve"]);
            command.args(["-c", "mcp_servers.nemu.required=true"]);
            command.arg("-o").arg(work.join("answer.txt"));
            command.arg("-");
            command
        }
    };
    let mut child = command
        .current_dir(crate::folder::work()?)
        .stdin(Stdio::piped())
        .stdout(Stdio::from(out))
        .stderr(Stdio::from(err))
        .spawn()
        .map_err(|e| format!("{} を起動できなかった: {e}", brain.label()))?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(prompt(task).as_bytes())
            .map_err(|e| e.to_string())?;
    }
    Ok(child)
}

/// AI の最後の答え（NEMU. が言う。長さは縛らず、吹き出しには頭だけ出して、全部はチャットに残す）。AI が失敗して終わったら、わけを短く返す（くわしくはログ）
fn answer(brain: Brain, task: &str, work: &Path, success: bool) -> Result<String, String> {
    let file = match brain {
        Brain::Claude => work.join("out.txt"),
        Brain::Codex => work.join("answer.txt"),
    };
    let text = std::fs::read_to_string(file).unwrap_or_default();
    let text = match brain {
        Brain::Claude => claude_result(&text),
        Brain::Codex => text,
    };
    let text = text.trim();
    if success && !text.is_empty() {
        return Ok(text.to_string());
    }
    if logged_out(task, work) {
        return Err(format!("{}にログインし直してね", brain.label()));
    }
    Err(format!("{}が途中で止まっちゃった。ログはドキュメント\\NEMU\\logs の nemu-ai-…log", brain.label()))
}

/// Claude Code の stream-json の出力から、最後の答え（`result`）を取り出す
fn claude_result(out: &str) -> String {
    out.lines()
        .rev()
        .filter_map(|line| serde_json::from_str::<serde_json::Value>(line).ok())
        .find(|j| j["type"] == "result")
        .and_then(|j| j["result"].as_str().map(str::to_string))
        .unwrap_or_default()
}

/// ログインが切れて止まったか。AI の出力とエラー出力の最後のほうに、ログインのエラーが出ているかで見る。
/// Codex はエラー出力に頼み方の文（「ログインする…操作はしない」）や道具の結果をそのまま書くので、
/// 頼み方の行は除き、最後のほうだけを見る（ログイン切れなら、道具を呼ぶ前にすぐ止まる）
fn logged_out(task: &str, work: &Path) -> bool {
    let asked = prompt(task);
    let read = |name: &str| std::fs::read_to_string(work.join(name)).unwrap_or_default();
    let text = format!("{}\n{}", read("out.txt"), read("stderr.txt"));
    let lines: Vec<String> = text
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !asked.contains(*l))
        .map(str::to_lowercase)
        .collect();
    let tail = &lines[lines.len().saturating_sub(15)..];
    let words = ["not logged in", "/login", "log in", "login", "unauthorized", "401 ", "ログイン"];
    tail.iter().any(|l| words.iter().any(|w| l.contains(w)))
}

/// PATH の中から探す。なければ `extra` の場所を見る
fn find(names: &[&str], extra: &[PathBuf]) -> Option<PathBuf> {
    let path = std::env::var_os("PATH").unwrap_or_default();
    std::env::split_paths(&path)
        .flat_map(|dir| names.iter().map(move |name| dir.join(name)))
        .chain(extra.iter().cloned())
        .find(|p| p.is_file())
}

/// Claude Code をインストーラーで入れたときの場所
fn home_bin(name: &str) -> PathBuf {
    let home = std::env::var_os("USERPROFILE").unwrap_or_default();
    PathBuf::from(home).join(".local").join("bin").join(name)
}

/// Codex のデスクトップアプリに入っている CLI の場所（#36 の試作と同じ探し方）
fn codex_app() -> Vec<PathBuf> {
    let output = hidden(Command::new("powershell.exe"))
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "(Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1).InstallLocation",
        ])
        .output();
    let Ok(output) = output else {
        return Vec::new();
    };
    let dir = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if dir.is_empty() {
        return Vec::new();
    }
    vec![PathBuf::from(dir).join(r"app\resources\codex.exe")]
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
        let _ = hidden(Command::new("taskkill"))
            .args(["/PID", &child.id().to_string(), "/T", "/F"])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
    let _ = child.kill();
    let _ = child.wait();
}

/// AI の CLI の出力（out.txt と stderr.txt）の大きさの合計。増えていれば、AI はまだ作業している
fn output_len(work: &Path) -> u64 {
    ["out.txt", "stderr.txt"]
        .iter()
        .filter_map(|name| std::fs::metadata(work.join(name)).ok())
        .map(|m| m.len())
        .sum()
}

/// 前に任せたときの記録と CLI の出力のフォルダ（NEMU. のフォルダの logs と、前の版が置いた %TEMP% の nemu-ai-…）のうち、
/// 7 日より古いものを消す
fn remove_old_logs() {
    const KEEP: Duration = Duration::from_secs(7 * 24 * 60 * 60);
    let dirs = [crate::folder::logs().ok(), Some(std::env::temp_dir())];
    let entries = dirs.into_iter().flatten().filter_map(|dir| std::fs::read_dir(dir).ok()).flatten();
    for entry in entries {
        let Ok(entry) = entry else { continue };
        if !entry.file_name().to_string_lossy().starts_with("nemu-ai-") {
            continue;
        }
        let old = entry
            .metadata()
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.elapsed().ok())
            .is_some_and(|age| age > KEEP);
        if old {
            let path = entry.path();
            let _ = if path.is_dir() { std::fs::remove_dir_all(&path) } else { std::fs::remove_file(&path) };
        }
    }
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
    fn claude_result_takes_the_last_result_line() {
        let out = concat!(
            "{\"type\":\"system\",\"subtype\":\"init\"}\n",
            "{\"type\":\"assistant\",\"message\":{\"content\":[{\"type\":\"text\",\"text\":\"途中\"}]}}\n",
            "{\"type\":\"result\",\"subtype\":\"success\",\"result\":\"曲をかけたよ\"}\n"
        );
        assert_eq!(claude_result(out), "曲をかけたよ");
        assert_eq!(claude_result("壊れた出力"), "");
    }

    #[test]
    fn log_keeps_text_without_image() {
        let packed = hand::pack_image(&[0xff, 0xd8, 0xff], "いまのウィンドウの画像");
        let text = hand::without_image(&packed);
        assert!(text.contains("いまのウィンドウの画像"));
        assert!(!text.contains("/9j/"), "base64 の画像がログに残っている: {text}");
        assert_eq!(hand::without_image("ふつうの返事"), "ふつうの返事");
    }

    #[test]
    fn output_len_grows_with_cli_output() {
        let work = std::env::temp_dir().join(format!("nemu-test-output-len-{}", std::process::id()));
        std::fs::create_dir_all(&work).unwrap();
        std::fs::write(work.join("out.txt"), "a").unwrap();
        let before = output_len(&work);
        std::fs::write(work.join("stderr.txt"), "bb").unwrap();
        assert!(output_len(&work) > before);
        let _ = std::fs::remove_dir_all(&work);
    }
}
