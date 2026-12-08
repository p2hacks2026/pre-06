//! NEMU. が腰かけられるウィンドウの上のふち（`sit`）。デスクトップに出ているウィンドウの上の端を、
//! NEMU. のウィンドウの左上からの CSS ピクセルにしてフロントエンドに返す（`app/src/actor/sit.ts` の `Ledge`）。
//! 前にあるウィンドウに隠れている部分は `open` から除く（そこには腰かけない）。

use tauri::WebviewWindow;

/// ウィンドウの上のふち
#[derive(serde::Serialize, Debug, PartialEq)]
pub struct Ledge {
    /// ウィンドウを見分ける番号（ウィンドウのハンドル）。0 より大きい
    id: f64,
    left: f64,
    right: f64,
    y: f64,
    /// ウィンドウの下の端（影をウィンドウの面に落とすのに使う）
    bottom: f64,
    /// ほかのウィンドウに隠れていない部分（[左, 右] の並び）
    open: Vec<[f64; 2]>,
}

/// 画面の上のウィンドウの形（物理ピクセル）
#[derive(Clone, Copy, Debug)]
struct Rect {
    left: f64,
    top: f64,
    right: f64,
    bottom: f64,
}

/// これより短いところには腰かけない（物理ピクセル。隠れた残りのすき間を入れないため）
const MIN_SPAN: f64 = 24.0;

/// `windows`（前にあるものから順に、物理ピクセル）の上のふちを、`origin`（NEMU. のウィンドウの左上、物理ピクセル）
/// からの CSS ピクセルにする。`scale` は拡大率
fn ledges_of(windows: &[(isize, Rect)], origin: (f64, f64), scale: f64) -> Vec<Ledge> {
    let css = |v: f64, o: f64| (v - o) / scale;
    windows
        .iter()
        .enumerate()
        .map(|(i, &(id, r))| {
            let mut open = vec![(r.left, r.right)];
            // 上のふちの高さで重なっている、前のウィンドウに隠れた部分を除く
            for &(_, front) in &windows[..i] {
                if front.top > r.top || front.bottom < r.top {
                    continue;
                }
                open = open
                    .into_iter()
                    .flat_map(|(a, b)| {
                        let mut out = Vec::new();
                        if front.left > a {
                            out.push((a, b.min(front.left)));
                        }
                        if front.right < b {
                            out.push((a.max(front.right), b));
                        }
                        out
                    })
                    .filter(|(a, b)| b - a >= MIN_SPAN)
                    .collect();
            }
            Ledge {
                id: id as f64,
                left: css(r.left, origin.0),
                right: css(r.right, origin.0),
                y: css(r.top, origin.1),
                bottom: css(r.bottom, origin.1),
                open: open.into_iter().map(|(a, b)| [css(a, origin.0), css(b, origin.0)]).collect(),
            }
        })
        .collect()
}

/// 腰かけられるウィンドウの上のふち（フロントエンドから呼ぶコマンド）。前にあるウィンドウから順に。
/// 調べられないとき（Windows でない）は空。
/// ウィンドウを数えるのに少し時間がかかるので、メインのスレッドを止めないよう async にする
#[tauri::command]
pub async fn window_ledges(window: WebviewWindow) -> Vec<Ledge> {
    let (Ok(pos), Ok(scale)) = (window.inner_position(), window.scale_factor()) else {
        return Vec::new();
    };
    ledges_of(&top_windows(), (f64::from(pos.x), f64::from(pos.y)), scale)
}

/// デスクトップに出ている、タイトルのあるいちばん上のウィンドウ（前にあるものから順に、物理ピクセル）。
/// 見えないもの・最小化したもの・隠れている（cloaked。ほかの仮想デスクトップ）もの・ツールのウィンドウ・
/// NEMU. 自身・デスクトップとタスクバーは入れない
#[cfg(windows)]
fn top_windows() -> Vec<(isize, Rect)> {
    use windows::core::BOOL;
    use windows::Win32::Foundation::{HWND, LPARAM, RECT};
    use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS};
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetClassNameW, GetWindowLongW, GetWindowRect, GetWindowTextLengthW, GetWindowThreadProcessId,
        IsIconic, IsWindowVisible, GWL_EXSTYLE, WS_EX_TOOLWINDOW,
    };
    unsafe extern "system" fn collect(hwnd: HWND, all: LPARAM) -> BOOL {
        // SAFETY: `all` は下の `EnumWindows` に渡した `Vec<HWND>` を指す
        unsafe { (*(all.0 as *mut Vec<HWND>)).push(hwnd) };
        true.into()
    }
    /// デスクトップ（壁紙）とタスクバーのウィンドウのクラス名
    const SHELL: [&str; 4] = ["Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd"];
    let me = std::process::id();
    let mut all: Vec<HWND> = Vec::new();
    unsafe {
        let _ = EnumWindows(Some(collect), LPARAM(&mut all as *mut Vec<HWND> as isize));
    }
    all.into_iter()
        .filter_map(|hwnd| unsafe {
            if !IsWindowVisible(hwnd).as_bool()
                || IsIconic(hwnd).as_bool()
                || GetWindowLongW(hwnd, GWL_EXSTYLE) as u32 & WS_EX_TOOLWINDOW.0 != 0
                || GetWindowTextLengthW(hwnd) == 0
            {
                return None;
            }
            let mut pid = 0u32;
            GetWindowThreadProcessId(hwnd, Some(&mut pid));
            if pid == me {
                return None;
            }
            let mut class = [0u16; 64];
            let length = GetClassNameW(hwnd, &mut class);
            let class = String::from_utf16_lossy(&class[..length.max(0) as usize]);
            if SHELL.contains(&class.as_str()) {
                return None;
            }
            let mut cloaked = 0u32;
            let read = DwmGetWindowAttribute(
                hwnd,
                DWMWA_CLOAKED,
                &mut cloaked as *mut u32 as *mut std::ffi::c_void,
                std::mem::size_of::<u32>() as u32,
            );
            if read.is_ok() && cloaked != 0 {
                return None;
            }
            // 見えている枠（Windows 10 からは、GetWindowRect は見えない影の分だけ大きい）
            let mut rect = RECT::default();
            let framed = DwmGetWindowAttribute(
                hwnd,
                DWMWA_EXTENDED_FRAME_BOUNDS,
                &mut rect as *mut RECT as *mut std::ffi::c_void,
                std::mem::size_of::<RECT>() as u32,
            );
            if framed.is_err() && GetWindowRect(hwnd, &mut rect).is_err() {
                return None;
            }
            if rect.right <= rect.left || rect.bottom <= rect.top {
                return None;
            }
            let rect = Rect {
                left: f64::from(rect.left),
                top: f64::from(rect.top),
                right: f64::from(rect.right),
                bottom: f64::from(rect.bottom),
            };
            Some((hwnd.0 as isize, rect))
        })
        .collect()
}

#[cfg(not(windows))]
fn top_windows() -> Vec<(isize, Rect)> {
    Vec::new()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rect(left: f64, top: f64, right: f64, bottom: f64) -> Rect {
        Rect { left, top, right, bottom }
    }

    #[test]
    fn converts_to_css_pixels_from_the_window() {
        let got = ledges_of(&[(7, rect(300.0, 500.0, 900.0, 800.0))], (100.0, 0.0), 2.0);
        assert_eq!(got.len(), 1);
        assert_eq!((got[0].id, got[0].left, got[0].right, got[0].y), (7.0, 100.0, 400.0, 250.0));
        assert_eq!(got[0].bottom, 400.0);
        assert_eq!(got[0].open, vec![[100.0, 400.0]]);
    }

    #[test]
    fn front_window_hides_part_of_the_edge() {
        let front = rect(500.0, 300.0, 700.0, 900.0);
        let back = rect(200.0, 400.0, 1000.0, 800.0);
        let got = ledges_of(&[(1, front), (2, back)], (0.0, 0.0), 1.0);
        assert_eq!(got[1].open, vec![[200.0, 500.0], [700.0, 1000.0]]);
    }

    #[test]
    fn front_window_below_the_edge_hides_nothing() {
        let front = rect(500.0, 600.0, 700.0, 900.0);
        let back = rect(200.0, 400.0, 1000.0, 800.0);
        let got = ledges_of(&[(1, front), (2, back)], (0.0, 0.0), 1.0);
        assert_eq!(got[1].open, vec![[200.0, 1000.0]]);
    }

    #[test]
    fn short_leftovers_are_dropped() {
        let front = rect(210.0, 300.0, 990.0, 900.0);
        let back = rect(200.0, 400.0, 1000.0, 800.0);
        let got = ledges_of(&[(1, front), (2, back)], (0.0, 0.0), 1.0);
        assert!(got[1].open.is_empty());
    }
}
