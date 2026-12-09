//! NEMU. のウィンドウを、タスクバーより前に保つ。
//! NEMU. のウィンドウは最前面（alwaysOnTop）だが、タスクバーも最前面で、ほかのアプリを前に出したときなどに
//! タスクバーが NEMU. の上へ回ってくる。そうなると、タスクバーに腰かけた脚や、タスクバーの前に垂れたすそが隠れる。
//! ときどき重なりの順を見て、タスクバーが上にいたら、NEMU. をもう一度いちばん上の最前面にする

use std::time::Duration;
use tauri::WebviewWindow;

/// 重なりの順を見る間隔。隠れてから戻るまで、長くてもこれだけかかる
#[cfg_attr(not(windows), allow(dead_code))]
const INTERVAL: Duration = Duration::from_millis(150);

/// タスクバー（メインのモニターと、ほかのモニター）のウィンドウのクラス名
#[cfg_attr(not(windows), allow(dead_code))]
const TRAY: [&str; 2] = ["Shell_TrayWnd", "Shell_SecondaryTrayWnd"];

/// NEMU. より上にあるウィンドウ（クラス名、近いものから順）の中に、タスクバーがあるか
#[cfg_attr(not(windows), allow(dead_code))]
fn tray_above<'a>(mut above: impl Iterator<Item = &'a str>) -> bool {
    above.any(|class| TRAY.contains(&class))
}

/// `window` をタスクバーより前に保つ（裏で見張り続ける）。Windows でなければ何もしない
pub fn keep(window: &WebviewWindow) {
    #[cfg(windows)]
    if let Ok(hwnd) = window.hwnd() {
        let hwnd = hwnd.0 as isize;
        std::thread::spawn(move || loop {
            std::thread::sleep(INTERVAL);
            win::raise_over_tray(hwnd);
        });
    }
    #[cfg(not(windows))]
    let _ = window;
}

#[cfg(windows)]
mod win {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{
        GetClassNameW, GetWindow, SetWindowPos, GW_HWNDPREV, HWND_TOPMOST, SWP_ASYNCWINDOWPOS, SWP_NOACTIVATE, SWP_NOMOVE,
        SWP_NOOWNERZORDER, SWP_NOSIZE,
    };

    /// NEMU. より上にあるウィンドウのクラス名を、近いものから順に読む（NEMU. は最前面なので、上にあるのは最前面のものだけ）
    fn classes_above(hwnd: HWND) -> Vec<String> {
        let mut out = Vec::new();
        let mut at = hwnd;
        // 念のため、数に上限をつける（重なりの順が読んでいるあいだに変わっても、回り続けないように）
        for _ in 0..256 {
            let Ok(prev) = (unsafe { GetWindow(at, GW_HWNDPREV) }) else { break };
            if prev.is_invalid() {
                break;
            }
            let mut name = [0u16; 64];
            let length = unsafe { GetClassNameW(prev, &mut name) };
            out.push(String::from_utf16_lossy(&name[..length.max(0) as usize]));
            at = prev;
        }
        out
    }

    /// タスクバーが NEMU. より上にいたら、NEMU. をいちばん上の最前面にする。フォーカスは取らない。
    /// NEMU. のウィンドウを作ったスレッドが忙しくても待たない（SWP_ASYNCWINDOWPOS）
    pub fn raise_over_tray(hwnd: isize) {
        let me = HWND(hwnd as _);
        let above = classes_above(me);
        if !super::tray_above(above.iter().map(String::as_str)) {
            return;
        }
        unsafe {
            let _ = SetWindowPos(
                me,
                Some(HWND_TOPMOST),
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_ASYNCWINDOWPOS,
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn raises_only_when_a_taskbar_is_above() {
        assert!(tray_above(["Chrome_WidgetWin_1", "Shell_TrayWnd"].into_iter()));
        assert!(tray_above(["Shell_SecondaryTrayWnd"].into_iter()));
        assert!(!tray_above(["Chrome_WidgetWin_1", "Progman"].into_iter()));
        assert!(!tray_above(std::iter::empty()));
    }
}
