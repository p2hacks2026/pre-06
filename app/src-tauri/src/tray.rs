//! タスクトレイのアイコン。
//! NEMU. のウィンドウはタスクバーに出ないので、終わるときはここのメニューから終了する。
//! AI に任せる（`ai/`）、操作のデモ（`demo.rs`）と、動きを1つずつ出すデモ（歩く・ジャンプ・しゃがむ）も、ここのメニューから始める。
//! キャラの切り替えと、影をつける・消す、NEMU. を隠す、裏操作モード（#187）も、ここのメニューから。ルーティン（`routine.rs`）を時刻を待たずに試すのも。
//! アイコンは設定の画面で選んだもの（`app_icon.rs`）。

use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::time::Duration;

use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu},
    tray::TrayIconBuilder,
    App, AppHandle, Manager, Wry,
};

use crate::messages::{
    send_to_body, show_state, AgentState, BodyCommand, FollowMode, LowSample, PressStyle, SampleMotion,
    ScrollDirection,
};

/// 「歩く」を選ぶたびに、左と右へ交互に歩く
static WALK_LEFT: AtomicBool = AtomicBool::new(true);
/// 「画面の中を移動する」で、次に行く場所の番号
static NEXT_SPOT: AtomicUsize = AtomicUsize::new(0);
/// 「画面の中を移動する」で回る場所（画面の幅・高さに対する割合。高さが 1 より大きいのは床）
const SPOTS: [(f64, f64); 4] = [(0.3, 0.45), (0.55, 0.25), (0.75, 0.6), (0.6, 2.0)];

/// 「キャラを替える」に出すキャラの一覧。フロントエンド（`app/src/characters/index.ts`）と同じファイルを読む
const CHARACTER_LIST: &str = include_str!("../../src/characters/list.json");

#[derive(serde::Deserialize)]
struct CharacterEntry {
    id: String,
    name: String,
}

/// キャラの id と名前
fn character_list() -> Vec<CharacterEntry> {
    serde_json::from_str(CHARACTER_LIST).unwrap_or_else(|e| {
        eprintln!("キャラの一覧（app/src/characters/list.json）が読めない: {e}");
        Vec::new()
    })
}

/// メニューの「影をつける」。体が影をつけた・消したと知らせてきたら、チェックを合わせる
struct ShadowItem(CheckMenuItem<Wry>);
/// メニューの「裏操作モード」。設定画面で変えたら、チェックを合わせる
struct BackgroundItem(CheckMenuItem<Wry>);

/// 「動きを見る」の「透明なパネルを押す」で、パネルを出しているか
static PANEL: AtomicBool = AtomicBool::new(false);

/// NEMU. を隠しているか（#187）。隠しているあいだ、AI はいつも裏で操作する
static HIDDEN: AtomicBool = AtomicBool::new(false);

/// NEMU. を隠しているか
pub fn nemu_hidden() -> bool {
    HIDDEN.load(Ordering::Relaxed)
}

static QUITTING: AtomicBool = AtomicBool::new(false);

pub fn is_quitting() -> bool {
    QUITTING.load(Ordering::Relaxed)
}

fn request_quit(app: &AppHandle) {
    if QUITTING.swap(true, Ordering::Relaxed) {
        return;
    }
    send_to_body(app, BodyCommand::Quit);

    // WebView が準備中だったり応答しなかったりしても終了できるようにする。
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(5));
        app.exit(0);
    });
}

pub fn setup(app: &App) -> tauri::Result<()> {
    let quit = MenuItem::with_id(app, "quit", "NEMU. を終了", true, None::<&str>)?;
    let demo = MenuItem::with_id(
        app,
        "demo",
        "デモ：Chrome で「明日の天気」を調べる",
        true,
        None::<&str>,
    )?;
    // 裏操作モード（#187）：オンなら本物のマウス・キーボードを使わずに裏で操作し、NEMU. はその場で透明なパネルを指で押す
    let background = CheckMenuItem::with_id(
        app,
        "ai-background",
        "裏操作モード（マウスを使わずに裏で操作する）",
        true,
        crate::confirm::background(app.handle()),
        None::<&str>,
    )?;
    app.manage(BackgroundItem(background.clone()));
    // AI に任せる（#14）。使う人が自分のアカウントでログインした Claude Code か Codex を使う
    let ai = Submenu::with_items(
        app,
        "AI に任せる",
        true,
        &[
            &MenuItem::with_id(
                app,
                "ai-claude",
                format!("Claude Code：{}", crate::ai::TASK),
                true,
                None::<&str>,
            )?,
            &MenuItem::with_id(
                app,
                "ai-codex",
                format!("Codex：{}", crate::ai::TASK),
                true,
                None::<&str>,
            )?,
            &MenuItem::with_id(app, "ai-stop", "AI を止める", true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &background,
            // ふだんの Chrome（ログインしたまま）のタブを操作できるようにする拡張を入れる（`extension.rs`）
            &MenuItem::with_id(app, "ai-chrome-extension", "ふだんの Chrome とつなぐ（拡張を入れる）", true, None::<&str>)?,
        ],
    )?;
    // 待機の動き（何も指示がないあいだの動き）。待ち時間を飛ばすか、動きを1つずつ見る
    let idle = Submenu::with_id(app, "idle", "待機を見る", true)?;
    for (id, name) in IDLE_ACTS {
        idle.append(&MenuItem::with_id(
            app,
            format!("idle-{id}"),
            name,
            true,
            None::<&str>,
        )?)?;
    }
    let motions = Submenu::with_items(
        app,
        "動きを見る",
        true,
        &[
            &MenuItem::with_id(app, "motion-walk", "歩く", true, None::<&str>)?,
            &MenuItem::with_id(app, "motion-jump", "ジャンプ", true, None::<&str>)?,
            &MenuItem::with_id(app, "motion-move", "画面の中を移動する", true, None::<&str>)?,
            &MenuItem::with_id(app, "motion-crouch", "しゃがむ", true, None::<&str>)?,
            &MenuItem::with_id(app, "motion-hop", "はねる", true, None::<&str>)?,
            &MenuItem::with_id(app, "motion-tap", "クリック", true, None::<&str>)?,
            &MenuItem::with_id(
                app,
                "motion-stretch",
                "背伸びジャンプで押す",
                true,
                None::<&str>,
            )?,
            &MenuItem::with_id(app, "motion-leap", "大ジャンプで押す", true, None::<&str>)?,
            &MenuItem::with_id(app, "motion-press", "立って押す", true, None::<&str>)?,
            &MenuItem::with_id(
                app,
                "motion-squat-press",
                "しゃがんで押す",
                true,
                None::<&str>,
            )?,
            &MenuItem::with_id(
                app,
                "motion-prone-press",
                "腹ばいで押す",
                true,
                None::<&str>,
            )?,
            &MenuItem::with_id(
                app,
                "motion-drop-press",
                "飛び降りて押す",
                true,
                None::<&str>,
            )?,
            &MenuItem::with_id(app, "motion-scroll", "スクロール", true, None::<&str>)?,
            &MenuItem::with_id(app, "motion-type", "タイピング", true, None::<&str>)?,
            &MenuItem::with_id(app, "motion-panel", "透明なパネルを押す（もう一度でしまう）", true, None::<&str>)?,
            &MenuItem::with_id(app, "motion-grab", "つかまれる", true, None::<&str>)?,
            &MenuItem::with_id(app, "motion-spin", "回される", true, None::<&str>)?,
            &MenuItem::with_id(app, "motion-enter", "登場", true, None::<&str>)?,
            &MenuItem::with_id(app, "motion-exit", "退場（また出てくる）", true, None::<&str>)?,
            &MenuItem::with_id(app, "motion-say", "セリフを試す", true, None::<&str>)?,
            &MenuItem::with_id(app, "state-thinking", "状態：考え中", true, None::<&str>)?,
            &MenuItem::with_id(app, "state-working", "状態：作業中", true, None::<&str>)?,
            &MenuItem::with_id(app, "state-waiting", "状態：確認待ち", true, None::<&str>)?,
            &MenuItem::with_id(app, "state-done", "状態：できた", true, None::<&str>)?,
            &MenuItem::with_id(app, "state-trouble", "状態：困った", true, None::<&str>)?,
            &MenuItem::with_id(app, "state-idle", "状態：なし", true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &idle,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(
                app,
                "follow-chase",
                "マウスを追いかける",
                true,
                None::<&str>,
            )?,
            &MenuItem::with_id(
                app,
                "follow-become",
                "カーソルになる",
                true,
                None::<&str>,
            )?,
            &MenuItem::with_id(
                app,
                "follow-off",
                "マウスとあそぶのをやめる",
                true,
                None::<&str>,
            )?,
        ],
    )?;
    let characters = Submenu::with_id(app, "characters", "キャラを替える", true)?;
    for CharacterEntry { id, name } in character_list() {
        characters.append(&MenuItem::with_id(
            app,
            format!("character-{id}"),
            name,
            true,
            None::<&str>,
        )?)?;
    }
    // 影をつけるかどうかは体が覚えている（次に起動したときも同じ）。はじめのチェックは体の知らせで合わせる
    // ルーティン（#162）を、時刻を待たずに出す。できたら NEMU. の頭に「！」が出る
    let routine = MenuItem::with_id(app, "routine-try", "ルーティンを試す（「！」を出す）", true, None::<&str>)?;
    let shadow = CheckMenuItem::with_id(app, "shadow", "影をつける", true, true, None::<&str>)?;
    app.manage(ShadowItem(shadow.clone()));
    // いま動いているアニメーションの名前の札（#241）。オン・オフは体が覚えている（設定の画面でも変えられる）ので、チェックにはしない
    let motion_label = MenuItem::with_id(app, "motion-label", "動きの名前を出す・消す", true, None::<&str>)?;
    let hide = CheckMenuItem::with_id(app, "hide", "NEMU. を隠す", true, false, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[
            &motions,
            &characters,
            &shadow,
            &motion_label,
            &hide,
            &ai,
            &routine,
            &demo,
            &PredefinedMenuItem::separator(app)?,
            &quit,
        ],
    )?;
    let tray = TrayIconBuilder::with_id(crate::app_icon::TRAY_ID)
        .icon(crate::app_icon::image(&crate::app_icon::current(
            app.handle(),
        ))?)
        .tooltip("NEMU.")
        .menu(&menu)
        .show_menu_on_left_click(true)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "quit" => request_quit(app),
            _ if is_quitting() => {}
            "demo" => crate::demo::start(app),
            "ai-claude" => {
                crate::ai::start(app, crate::cli::Brain::Claude, crate::ai::TASK, false);
            }
            "ai-codex" => {
                crate::ai::start(app, crate::cli::Brain::Codex, crate::ai::TASK, false);
            }
            "ai-stop" => crate::ai::stop(),
            "ai-chrome-extension" => crate::extension::open_install(app),
            "ai-background" => {
                let on = app.state::<BackgroundItem>().0.is_checked().unwrap_or(true);
                if let Err(e) = crate::confirm::set_background_mode(app, on) {
                    eprintln!("裏操作モードを残せなかった: {e}");
                }
            }
            "hide" => {
                if let Some(window) = app.get_webview_window("main") {
                    let hide = !HIDDEN.load(Ordering::Relaxed);
                    let shown = if hide { window.hide() } else { window.show() };
                    match shown {
                        Ok(()) => HIDDEN.store(hide, Ordering::Relaxed),
                        Err(e) => eprintln!("NEMU. を隠せなかった: {e}"),
                    }
                }
            }
            "motion-label" => send_to_body(app, BodyCommand::MotionLabel { on: None }),
            "routine-try" => crate::routine::try_first(app),
            // チェックはメニューが先に切り替えている。体に伝え、体からの知らせでチェックをもう一度合わせる
            "shadow" => {
                let on = app.state::<ShadowItem>().0.is_checked().unwrap_or(true);
                send_to_body(app, BodyCommand::SetShadow { on });
            }
            id => {
                if let Some(character) = id.strip_prefix("character-") {
                    send_to_body(
                        app,
                        BodyCommand::SetCharacter {
                            character: character.into(),
                        },
                    );
                } else {
                    play_motion(app, id);
                }
            }
        });
    tray.build(app)?;
    Ok(())
}

/// メニューの「影をつける」のチェックを、体の影に合わせる
pub fn show_shadow(app: &AppHandle, on: bool) {
    if let Some(item) = app.try_state::<ShadowItem>() {
        if let Err(e) = item.0.set_checked(on) {
            eprintln!("影のチェックを変えられなかった: {e}");
        }
    }
}

/// 「待機を見る」のメニュー。id は体の `IdleAct`（`app/src/character.ts`）。`skip` は待ち時間を次の段階まで飛ばす
const IDLE_ACTS: [(&str, &str); 11] = [
    ("skip", "待ち時間を飛ばす（次の段階へ）"),
    ("look", "きょろきょろ"),
    ("shift", "体重移動"),
    ("yawn", "あくび"),
    ("stretch", "のび"),
    ("neck", "首回し"),
    ("toeTap", "つま先トントン"),
    ("scratch", "頭かき"),
    ("phone", "スマホ"),
    ("doze", "居眠り"),
    ("startle", "はっと気づく"),
];

/// メニューの「裏操作モード」のチェックを合わせる
pub fn show_background(app: &AppHandle, on: bool) {
    if let Some(item) = app.try_state::<BackgroundItem>() {
        let _ = item.0.set_checked(on);
    }
}

/// タスクトレイと設定画面から同じ動きを実行する。
pub fn play_motion(app: &AppHandle, id: &str) -> bool {
    if is_quitting() {
        return false;
    }
    match id {
        "motion-walk" => walk(app),
        "motion-move" => move_around(app),
        "motion-jump" => send_to_body(app, BodyCommand::Jump { id: None }),
        "motion-crouch" => send_to_body(
            app,
            BodyCommand::Crouch {
                id: None,
                seconds: None,
            },
        ),
        "motion-tap" => send_to_body(
            app,
            BodyCommand::Tap {
                id: None,
                x: None,
                y: None,
            },
        ),
        "motion-stretch" => send_to_body(
            app,
            BodyCommand::PressSample {
                style: PressStyle::Stretch,
            },
        ),
        "motion-leap" => send_to_body(
            app,
            BodyCommand::PressSample {
                style: PressStyle::Leap,
            },
        ),
        "motion-squat-press" => send_to_body(
            app,
            BodyCommand::PressLowSample {
                how: LowSample::Squat,
            },
        ),
        "motion-prone-press" => send_to_body(
            app,
            BodyCommand::PressLowSample {
                how: LowSample::Prone,
            },
        ),
        "motion-drop-press" => send_to_body(
            app,
            BodyCommand::PressLowSample {
                how: LowSample::Drop,
            },
        ),
        "motion-scroll" => send_to_body(
            app,
            BodyCommand::Scroll {
                id: None,
                direction: ScrollDirection::Down,
                seconds: None,
            },
        ),
        "motion-type" => send_to_body(
            app,
            BodyCommand::TypeText {
                id: None,
                text: "明日の天気".into(),
                x: None,
                y: None,
            },
        ),
        "motion-panel" => {
            let on = !PANEL.fetch_xor(true, Ordering::Relaxed);
            send_to_body(app, BodyCommand::Panel { on });
        }
        "motion-hop" => sample(app, SampleMotion::Hop),
        "motion-press" => sample(app, SampleMotion::Press),
        "motion-grab" => sample(app, SampleMotion::Grab),
        "motion-spin" => sample(app, SampleMotion::Spin),
        "motion-enter" => sample(app, SampleMotion::Enter),
        "motion-exit" => sample(app, SampleMotion::Exit),
        "motion-say" => send_to_body(app, BodyCommand::SaySample),
        id if id.starts_with("idle-") => {
            let act = &id["idle-".len()..];
            send_to_body(
                app,
                BodyCommand::Idle {
                    act: (act != "skip").then(|| act.to_string()),
                },
            );
        }
        "state-thinking" => show_state(app, AgentState::Thinking, None),
        "state-working" => show_state(app, AgentState::Working, None),
        "state-waiting" => show_state(app, AgentState::Waiting, None),
        "state-done" => show_state(app, AgentState::Done, None),
        "state-trouble" => show_state(app, AgentState::Trouble, None),
        "state-idle" => show_state(app, AgentState::Idle, None),
        "follow-chase" => follow(app, FollowMode::Chase),
        "follow-become" => follow(app, FollowMode::Become),
        "follow-off" => follow(app, FollowMode::Off),
        _ => return false,
    }
    true
}

fn sample(app: &AppHandle, motion: SampleMotion) {
    send_to_body(app, BodyCommand::Sample { motion });
}

fn follow(app: &AppHandle, mode: FollowMode) {
    send_to_body(app, BodyCommand::FollowCursor { mode });
}

/// 画面の中の決まった場所を、選ぶたびに順に回る（最後は床に下りる）
fn move_around(app: &AppHandle) {
    let Some((width, height)) = css_size(app) else {
        return;
    };
    let (fx, fy) = SPOTS[NEXT_SPOT.fetch_add(1, Ordering::Relaxed) % SPOTS.len()];
    send_to_body(
        app,
        BodyCommand::MoveTo {
            id: None,
            x: width * fx,
            y: height * fy,
        },
    );
}

/// NEMU. のウィンドウの大きさ（CSS ピクセル）
fn css_size(app: &AppHandle) -> Option<(f64, f64)> {
    let window = app.get_webview_window("main")?;
    let size = window.inner_size().ok()?;
    let scale = window.scale_factor().ok()?;
    Some((
        f64::from(size.width) / scale,
        f64::from(size.height) / scale,
    ))
}

/// 画面の左の 3 割のところと、右の端の近く（最初に立っている場所）へ、交互に歩く
fn walk(app: &AppHandle) {
    let Some((width, _)) = css_size(app) else {
        return;
    };
    let left = WALK_LEFT.fetch_xor(true, Ordering::Relaxed);
    let x = if left { width * 0.3 } else { width - 200.0 };
    send_to_body(
        app,
        BodyCommand::WalkTo {
            id: None,
            x,
            y: 0.0,
        },
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    /// キャラの一覧（フロントエンドと同じファイル）が読めて、最初に出すキャラ（nemu）が入っている
    #[test]
    fn reads_character_list() {
        let list = character_list();
        assert!(list.iter().any(|c| c.id == "nemu"));
        assert!(list.iter().all(|c| !c.id.is_empty() && !c.name.is_empty()));
    }
}
