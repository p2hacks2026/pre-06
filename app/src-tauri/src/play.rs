//! 気になったアプリを開いて、短い操作をする（指示書 E）。いまは Windows の電卓で 2＋3 を計算するだけ。
//!
//! 使う人が設定で有効にしたとき（体のほうで頻度を数える）か、デバッグ画面から呼ばれる。どちらも同じ `start`。
//! 使う人の式を上書きしない：電卓がもう開いていたら触らない。1 つ押すたびに、電卓がいちばん前にあって、
//! 出ている数が自分の押した通りかを確かめ、ちがえば（使う人が触った・閉じた・ほかのアプリに移った）残りをやめる。
//! 取り戻すためにフォーカスを動かしたり、ほかのウィンドウへキーを送ったりはしない

use std::time::Duration;

use tauri::AppHandle;

use crate::messages::{send_to_body, BodyCommand, Emotion};
use crate::perform::{Performer, Touch};
use crate::screen::Screen;

/// 押すボタン（UI Automation の ID）と、押したあとに出ているはずの数
const KEYS: [(&str, &str); 4] = [("num2Button", "2"), ("plusButton", "2"), ("num3Button", "3"), ("equalButton", "5")];

/// 電卓の表示の名前（「表示は 5 です」「Display is 5」など）から、数だけを取り出す
#[cfg_attr(not(windows), allow(dead_code))]
pub fn digits(name: &str) -> String {
    name.chars().filter(|c| c.is_ascii_digit() || matches!(c, '.' | '-')).collect()
}

/// 体のほうから（設定で有効にしたときの、ふだんの発生）
#[tauri::command]
pub fn play_app(app: AppHandle) {
    start(&app);
}

/// 始める。ほかの操作を演じている途中なら、何もしない（割り込まない）
pub fn start(app: &AppHandle) {
    let Some(performer) = Performer::begin(app) else { return };
    std::thread::spawn(move || {
        if let Err(e) = run(&performer) {
            eprintln!("電卓で遊ぶ：やめた（{e}）");
        }
    });
}

fn is_calc(title: &str) -> bool {
    title.contains("電卓") || title.to_lowercase().contains("calculator")
}

fn run(performer: &Performer) -> Result<(), String> {
    let blocked = crate::confirm::blocked_apps(performer.app());
    let mut screen = Screen::new()?;
    if screen.windows(&blocked)?.iter().any(|w| is_calc(&w.title)) {
        return Err("電卓はもう開いている（使う人の式を上書きしない）".into());
    }
    performer.say("電卓……ちょっと触ってみよ。", Emotion::Relaxed);
    screen.open_app("電卓", &blocked).or_else(|_| screen.open_app("calculator", &blocked))?;
    std::thread::sleep(Duration::from_millis(900));
    // 開いたばかりで、0 が出ていることを確かめる
    let mut shown = "0".to_string();
    check(&screen, &shown)?;
    for (id, after) in KEYS {
        let at = screen.calc_button(id)?;
        performer.press_checked(at, true, |touch| match touch {
            Touch::Check => check(&screen, &shown),
            Touch::Send => screen.calc_press(id),
        })?;
        shown = after.to_string();
        // 電卓の表示が追いつくのを少し待つ
        std::thread::sleep(Duration::from_millis(250));
    }
    check(&screen, &shown)?;
    std::thread::sleep(Duration::from_millis(500));
    performer.say("5。……うん、合ってる。", Emotion::Happy);
    std::thread::sleep(Duration::from_millis(2600));
    // 離れる。電卓は開いたまま残す
    send_to_body(performer.app(), BodyCommand::StrollNow);
    Ok(())
}

/// 電卓がいちばん前にあって、出ている数が `shown` のままか
fn check(screen: &Screen, shown: &str) -> Result<(), String> {
    if !screen.calc_in_front() {
        return Err("使う人がほかのウィンドウに移った".into());
    }
    let now = screen.calc_result()?;
    if now != shown {
        return Err(format!("電卓の表示が {shown} ではなく {now} になっている（使う人が触った）"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_number_from_the_display_name() {
        assert_eq!(digits("表示は 5 です"), "5");
        assert_eq!(digits("Display is -2.5"), "-2.5");
        assert_eq!(digits("表示は 0 です"), "0");
    }

    #[test]
    fn knows_the_calculator_window() {
        assert!(is_calc("電卓") && is_calc("Calculator") && !is_calc("メモ帳"));
    }
}
