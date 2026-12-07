//! 定型の操作のデモ：NEMU. が Chrome で新規タブを開き、「明日の天気」を検索する（#85 のモック v2 と同じタスク）。
//! 押すたびに「押す場所を先に取る → 真下まで歩く → 使う人の承認を待つ → 手を伸ばして（届かなければジャンプして）押す」。
//! AI とつないで操作を決めるのは #14・#36。ここでは操作の中身は決まっていて、見せ方の流れだけを作る。

use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager};

use crate::chrome::{Chrome, Step, Target};
use crate::messages::{send_to_body, BodyCommand, BodyEvent, Emotion};

/// デモが動いているあいだ、体で起きたことをここに流す
static INBOX: Mutex<Option<Sender<BodyEvent>>> = Mutex::new(None);
/// デモが体に送る指示の id（ほかの指示と重ならないよう、大きな数から）
static NEXT_ID: AtomicU32 = AtomicU32::new(1000);

/// 検索する言葉
const QUERY: &str = "明日の天気";

/// 承認を待つ長さ
const APPROVAL_TIMEOUT: Duration = Duration::from_secs(60);

/// デモを始める（タスクトレイのメニューから呼ぶ）。動いている途中なら何もしない
pub fn start(app: &AppHandle) {
    start_task(app, run);
}

/// Chrome を開き、使う人が閉じたらポケットにしまう動きをするデモ
pub fn start_close(app: &AppHandle) {
    start_task(app, run_close);
}

fn start_task(app: &AppHandle, task: fn(&AppHandle, &Receiver<BodyEvent>) -> Result<(), String>) {
    let (tx, rx) = channel();
    {
        let mut inbox = INBOX.lock().unwrap();
        if inbox.is_some() {
            say(app, "いま操作しているところだよ", Emotion::Relaxed);
            return;
        }
        *inbox = Some(tx);
    }
    let app = app.clone();
    std::thread::spawn(move || {
        if let Err(e) = task(&app, &rx) {
            say(&app, &format!("うまくいかなかった…（{e}）"), Emotion::Sad);
        }
        *INBOX.lock().unwrap() = None;
    });
}

fn run_close(app: &AppHandle, _rx: &Receiver<BodyEvent>) -> Result<(), String> {
    say(app, "専用の Chrome を開くね", Emotion::Happy);
    let chrome = Chrome::open()?;
    say(
        app,
        "Chrome を自分で閉じてみてね。閉じたらポケットにしまうよ",
        Emotion::Relaxed,
    );
    chrome.wait_closed(Duration::from_secs(300))?;
    say(app, "閉じたのを見つけたよ。ポケットにしまうね", Emotion::Happy);
    let id = next_id();
    send_to_body(app, BodyCommand::Pocket { id: Some(id) });
    wait(_rx, Duration::from_secs(10), |event| match event {
        BodyEvent::Done { id: done, interrupted } if *done == id => Some(!interrupted),
        _ => None,
    })?;
    say(app, "しまえたよ！", Emotion::Happy);
    Ok(())
}

/// 体で起きたことを、動いているデモに渡す。デモが動いていて受け取ったら true
pub fn deliver(event: &BodyEvent) -> bool {
    match INBOX.lock().unwrap().as_ref() {
        Some(tx) => tx.send(event.clone()).is_ok(),
        None => false,
    }
}

fn run(app: &AppHandle, rx: &Receiver<BodyEvent>) -> Result<(), String> {
    say(app, "Chrome を開くね", Emotion::Happy);
    let chrome = Chrome::open()?;
    operate(app, rx, &chrome, Step::NewTab, "新しいタブを開くよ", None)?;
    // 新しいタブのアドレスバーが出るのを待つ
    std::thread::sleep(Duration::from_millis(800));
    operate(
        app,
        rx,
        &chrome,
        Step::Address,
        &format!("ここに「{QUERY}」を入れて調べるよ"),
        Some(QUERY),
    )?;
    say(app, &format!("「{QUERY}」を調べたよ！"), Emotion::Happy);
    Ok(())
}

/// 1つの操作：押す場所を先に取る → 真下まで歩く → 承認を待つ → 押す
fn operate(
    app: &AppHandle,
    rx: &Receiver<BodyEvent>,
    chrome: &Chrome,
    step: Step,
    what: &str,
    text: Option<&str>,
) -> Result<(), String> {
    let target = chrome.locate(step)?;
    let (x, y) = to_css(app, &target)?;

    let walk = next_id();
    send_to_body(app, BodyCommand::WalkTo { id: Some(walk), x, y });
    let arrived = wait(rx, Duration::from_secs(30), |e| match e {
        BodyEvent::Done { id, interrupted } if *id == walk => Some(!interrupted),
        _ => None,
    })?;
    if !arrived {
        return Err("歩いている途中で止められた".into());
    }

    say(app, &format!("{what}。押していい？ わたしをクリックしてね"), Emotion::Happy);
    wait(rx, APPROVAL_TIMEOUT, |e| matches!(e, BodyEvent::Clicked).then_some(()))
        .map_err(|_| "返事がなかったので、やめておくね".to_string())?;

    let press = next_id();
    send_to_body(app, BodyCommand::PressAt { id: Some(press), x, y });
    wait(rx, Duration::from_secs(10), |e| match e {
        BodyEvent::Touched { id } if *id == press => Some(()),
        _ => None,
    })?;
    let pressed = chrome.press(step, &target, text);
    send_to_body(app, BodyCommand::Release { id: press });
    // 押せなかったときも、着地してから伝える
    wait(rx, Duration::from_secs(10), |e| match e {
        BodyEvent::Done { id, .. } if *id == press => Some(()),
        _ => None,
    })?;
    pressed
}

/// 画面の物理ピクセルを、NEMU. のウィンドウの左上からの CSS ピクセルにする（決定 005）
fn to_css(app: &AppHandle, target: &Target) -> Result<(f64, f64), String> {
    let window = app.get_webview_window("main").ok_or("NEMU. のウィンドウがない")?;
    let pos = window.inner_position().map_err(|e| e.to_string())?;
    let scale = window.scale_factor().map_err(|e| e.to_string())?;
    Ok((
        f64::from(target.x - pos.x) / scale,
        f64::from(target.y - pos.y) / scale,
    ))
}

/// 体からの知らせを、`pick` が Some を返すまで待つ。ほかの知らせは読み捨てる
fn wait<T>(
    rx: &Receiver<BodyEvent>,
    timeout: Duration,
    mut pick: impl FnMut(&BodyEvent) -> Option<T>,
) -> Result<T, String> {
    let until = Instant::now() + timeout;
    loop {
        let left = until.saturating_duration_since(Instant::now());
        let event = rx.recv_timeout(left).map_err(|_| "体から返事がこなかった".to_string())?;
        if let Some(value) = pick(&event) {
            return Ok(value);
        }
    }
}

fn say(app: &AppHandle, text: &str, emotion: Emotion) {
    send_to_body(
        app,
        BodyCommand::Say {
            id: None,
            text: text.into(),
            emotion: Some(emotion),
        },
    );
}

fn next_id() -> u32 {
    NEXT_ID.fetch_add(1, Ordering::Relaxed)
}
