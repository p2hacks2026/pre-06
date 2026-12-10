//! 操作を体で演じる：押す場所の真下まで歩く → 手を伸ばして（届かなければジャンプして）押す。打つ、スクロールする。
//! 定型のデモ（`demo.rs`）と、AI が使うNEMU.の手のパーツ（`hand.rs`）が使う。演じるのは、いちどに1つだけ。
//! 押す前に使う人の承認は取らない（こうのすけ 12/7「いちいち聞かなくていい」）。止めたいときは NEMU. をクリックする（`ai/`）。

use std::cell::Cell;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager};

use crate::messages::{send_to_body, BodyCommand, BodyEvent, Emotion, ScrollDirection};

/// 演じているあいだ、体で起きたことをここに流す
static INBOX: Mutex<Option<Sender<BodyEvent>>> = Mutex::new(None);
/// 演じるときに体に送る指示の id（ほかの指示と重ならないよう、大きな数から）
static NEXT_ID: AtomicU32 = AtomicU32::new(1000);

/// スクロールの動きを始めてから、後ろを向ききって手をかけるまで（`actor/timing.ts` の SCROLL_TURN_TIME 0.35 秒と、腕を上げる時間）
const SCROLL_GRAB: Duration = Duration::from_millis(450);
/// タブを開く動きを始めてから、投げた粒がはじけて紙に広がるまで（`characters/open-tab-pose.ts` の OPEN_POP。変えたら両方直す）
const OPEN_POP: Duration = Duration::from_millis(950);

/// 画面の物理ピクセルの点（UI Automation とマウスの座標）
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Point {
    pub x: i32,
    pub y: i32,
}

/// 体を使って操作を演じる役。持っているあいだ、体で起きたことを受け取る。手放すと、ほかの役が演じられる
pub struct Performer {
    app: AppHandle,
    rx: Receiver<BodyEvent>,
    /// 透明なパネルを出しているか（裏操作モード、#187）
    panel: Cell<bool>,
}

impl Performer {
    /// アプリ（確認のカードを出す・状態を見せるため）
    pub fn app(&self) -> &AppHandle {
        &self.app
    }

    /// 演じはじめる。ほかの役が演じている途中なら None
    pub fn begin(app: &AppHandle) -> Option<Self> {
        let (tx, rx) = channel();
        let mut inbox = INBOX.lock().unwrap();
        if inbox.is_some() {
            return None;
        }
        *inbox = Some(tx);
        // 家にいたら、体が要るので出てくる（終わったら戻る）
        crate::place::begin_work(app);
        Some(Self {
            app: app.clone(),
            rx,
            panel: Cell::new(false),
        })
    }

    pub fn say(&self, text: &str, emotion: Emotion) {
        say(&self.app, text, emotion);
    }

    /// 体の前に透明なパネルを出して、指でちょんちょん押しつづける（裏操作モード、#187）。`on` が false でしまう。
    /// 体の返事は待たない（NEMU. を隠しているあいだは、体が動かないこともあるため）
    pub fn panel(&self, on: bool) {
        if self.panel.replace(on) != on {
            send_to_body(&self.app, BodyCommand::Panel { on });
        }
    }

    /// `at` へ歩いていって手を伸ばして押す（歩くのも押す動きの一部）。手が届いたら `click` で本当に押し、着地するまで待つ
    pub fn press(
        &self,
        at: Point,
        adaptive: bool,
        click: impl FnOnce() -> Result<(), String>,
    ) -> Result<(), String> {
        let (x, y) = self.to_css(at)?;
        let cursor = if adaptive { crate::screen::hide_current_cursor() } else { None };
        if !adaptive {
            self.walk_to(x, y)?;
        }
        let press = next_id();
        send_to_body(&self.app, BodyCommand::PressAt { id: Some(press), x, y, style: None, adaptive });
        let touched = self.wait(Duration::from_secs(30), |e| match e {
            BodyEvent::Touched { id } if *id == press => Some(true),
            BodyEvent::Done { id, .. } if *id == press => Some(false),
            _ => None,
        })?;
        if !touched {
            return Err("押す動きがクリックの前に止まった".into());
        }
        drop(cursor);
        let clicked = click();
        let _cursor = if adaptive { crate::screen::hide_current_cursor() } else { None };
        send_to_body(&self.app, BodyCommand::Release { id: press });
        // 押せなかったときも、着地してから伝える
        self.wait(Duration::from_secs(10), |e| match e {
            BodyEvent::Done { id, .. } if *id == press => Some(()),
            _ => None,
        })?;
        clicked
    }

    /// `at` の真下まで歩いて、`text` を打つ動きをする。そのあいだに `typing` で本当に打つ
    pub fn type_text(
        &self,
        text: &str,
        at: Option<Point>,
        typing: impl FnOnce() -> Result<(), String>,
    ) -> Result<(), String> {
        let _cursor = crate::screen::hide_current_cursor();
        if let Some(at) = at {
            let (x, y) = self.to_css(at)?;
            self.walk_to(x, y)?;
        }
        let id = next_id();
        send_to_body(
            &self.app,
            BodyCommand::TypeText {
                id: Some(id),
                text: text.into(),
                x: None,
                y: None,
            },
        );
        let typed = typing();
        self.wait(Duration::from_secs(30), |e| match e {
            BodyEvent::Done { id: done, .. } if *done == id => Some(()),
            _ => None,
        })?;
        typed
    }

    /// 全身でスクロールする動きをしながら、`scrolling` で本当にスクロールする。
    /// 本当のスクロールは、後ろを向いて手をかけてから（SCROLL_GRAB のあと）。先にページが動かないように
    pub fn scroll(
        &self,
        direction: ScrollDirection,
        scrolling: impl FnOnce() -> Result<(), String>,
    ) -> Result<(), String> {
        let id = next_id();
        send_to_body(
            &self.app,
            BodyCommand::Scroll {
                id: Some(id),
                direction,
                seconds: Some(1.2),
            },
        );
        if self
            .wait_until(SCROLL_GRAB, |e| match e {
                BodyEvent::Done { id: done, interrupted: true } if *done == id => Some(()),
                _ => None,
            })?
            .is_some()
        {
            return Err("スクロールする前に止められた".into());
        }
        let scrolled = scrolling();
        self.wait(Duration::from_secs(10), |e| match e {
            BodyEvent::Done { id: done, .. } if *done == id => Some(()),
            _ => None,
        })?;
        scrolled
    }

    /// ポーチから光る粒を出して投げ、`at`（新しいタブが出る場所。省くと頭の上の少し横）ではじけさせる動きをする。
    /// 粒がはじけるとき（OPEN_POP のあと）に `opening` で本当にタブを開く。
    /// 紙が消える・うなずくのは待たない（そのあいだに AI が次へ進める。次の動きが来たら、体がそこで切りかえる）
    pub fn open_tab(
        &self,
        at: Option<Point>,
        opening: impl FnOnce() -> Result<(), String>,
    ) -> Result<(), String> {
        let (x, y) = match at {
            Some(at) => {
                let (x, y) = self.to_css(at)?;
                (Some(x), Some(y))
            }
            None => (None, None),
        };
        let id = next_id();
        send_to_body(
            &self.app,
            BodyCommand::OpenTab {
                id: Some(id),
                x,
                y,
                width: None,
                height: None,
                title: None,
            },
        );
        if self
            .wait_until(OPEN_POP, |e| match e {
                BodyEvent::Done { id: done, interrupted: true } if *done == id => Some(()),
                _ => None,
            })?
            .is_some()
        {
            return Err("タブを開く前に止められた".into());
        }
        opening()
    }

    /// デバッグ用の「クリックを試す」：使う人が画面のどこかを押すのを待ち、その点（画面の物理ピクセル）を返す。
    /// 右クリックか `stopped` が true になったら None。待っているあいだ、体は画面のどこでもクリックを受け取る
    pub fn pick(&self, stopped: impl Fn() -> bool) -> Result<Option<Point>, String> {
        send_to_body(&self.app, BodyCommand::PickPoint { on: true });
        let picked = loop {
            if stopped() {
                break None;
            }
            let event = self.wait_until(Duration::from_millis(200), |e| match e {
                BodyEvent::Picked { x, y } => Some(Some((*x, *y))),
                BodyEvent::PickCancelled => Some(None),
                _ => None,
            })?;
            if let Some(picked) = event {
                break picked;
            }
        };
        send_to_body(&self.app, BodyCommand::PickPoint { on: false });
        picked.map(|(x, y)| self.to_screen(x, y)).transpose()
    }

    fn walk_to(&self, x: f64, y: f64) -> Result<(), String> {
        let walk = next_id();
        send_to_body(&self.app, BodyCommand::WalkTo { id: Some(walk), x, y, slow: false });
        let arrived = self.wait(Duration::from_secs(30), |e| match e {
            BodyEvent::Done { id, interrupted } if *id == walk => Some(!interrupted),
            _ => None,
        })?;
        if arrived {
            Ok(())
        } else {
            Err("歩いている途中で止められた".into())
        }
    }

    /// 画面の物理ピクセルを、NEMU. のウィンドウの左上からの CSS ピクセルにする（決定 005）
    /// NEMU. のウィンドウの拡大率（CSS ピクセル 1 つが、画面の物理ピクセルいくつか）
    pub fn scale(&self) -> f64 {
        self.app
            .get_webview_window("main")
            .and_then(|w| w.scale_factor().ok())
            .unwrap_or(1.0)
    }

    fn to_css(&self, at: Point) -> Result<(f64, f64), String> {
        let window = self
            .app
            .get_webview_window("main")
            .ok_or("NEMU. のウィンドウがない")?;
        let pos = window.inner_position().map_err(|e| e.to_string())?;
        let scale = window.scale_factor().map_err(|e| e.to_string())?;
        Ok((
            f64::from(at.x - pos.x) / scale,
            f64::from(at.y - pos.y) / scale,
        ))
    }

    /// `to_css` の逆：NEMU. のウィンドウの左上からの CSS ピクセルを、画面の物理ピクセルにする
    fn to_screen(&self, x: f64, y: f64) -> Result<Point, String> {
        let window = self
            .app
            .get_webview_window("main")
            .ok_or("NEMU. のウィンドウがない")?;
        let pos = window.inner_position().map_err(|e| e.to_string())?;
        let scale = window.scale_factor().map_err(|e| e.to_string())?;
        Ok(Point {
            x: pos.x + (x * scale).round() as i32,
            y: pos.y + (y * scale).round() as i32,
        })
    }

    /// 体からの知らせを、`pick` が Some を返すまで待つ。ほかの知らせは読み捨てる
    fn wait<T>(
        &self,
        timeout: Duration,
        pick: impl FnMut(&BodyEvent) -> Option<T>,
    ) -> Result<T, String> {
        self.wait_until(timeout, pick)?
            .ok_or_else(|| "体から返事がこなかった".to_string())
    }

    fn wait_until<T>(
        &self,
        timeout: Duration,
        mut pick: impl FnMut(&BodyEvent) -> Option<T>,
    ) -> Result<Option<T>, String> {
        let until = Instant::now() + timeout;
        loop {
            let left = until.saturating_duration_since(Instant::now());
            let event = match self.rx.recv_timeout(left) {
                Ok(event) => event,
                Err(RecvTimeoutError::Timeout) => return Ok(None),
                Err(RecvTimeoutError::Disconnected) => return Err("体から返事がこなかった".into()),
            };
            if let Some(value) = pick(&event) {
                return Ok(Some(value));
            }
        }
    }
}

impl Drop for Performer {
    fn drop(&mut self) {
        self.panel(false);
        *INBOX.lock().unwrap() = None;
        crate::place::end_work(&self.app);
    }
}

/// 体で起きたことを、演じている役に渡す。演じている役がいて受け取ったら true
pub fn deliver(event: &BodyEvent) -> bool {
    match INBOX.lock().unwrap().as_ref() {
        Some(tx) => tx.send(event.clone()).is_ok(),
        None => false,
    }
}

/// その場で体の前を押す、ani_クリック の動きをする（キーを押すときなど。終わるのは待たない）
pub fn tap(app: &AppHandle) {
    send_to_body(app, BodyCommand::Tap { id: None, x: None, y: None, front: true });
}

pub fn say(app: &AppHandle, text: &str, emotion: Emotion) {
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
