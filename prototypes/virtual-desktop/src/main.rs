//! 仮想デスクトップの実験（外部監査の 差2、こうのすけ 12/8「仮想デスクトップから試す」）。
//! メモ帳を開き、NEMU. 用の仮想デスクトップに移して、使う人の画面を変えずに
//! (1) UI Automation で読めて文字を入れられるか (2) PrintWindow で撮れるか (3) 元に戻せるか を確かめる。
//! 実行：`cargo run --release`（このフォルダで）。メモ帳が一瞬開いて消える。保存はしない。

#[cfg(not(windows))]
fn main() {
    eprintln!("Windows だけ");
}

#[cfg(windows)]
fn main() {
    if let Err(e) = probe::run() {
        println!("NG 途中で止まった: {e}");
        std::process::exit(1);
    }
}

#[cfg(windows)]
mod probe {
    use std::time::{Duration, Instant};

    use uiautomation::patterns::UIValuePattern;
    use uiautomation::types::{TreeScope, UIProperty};
    use uiautomation::variants::Variant;
    use uiautomation::UIAutomation;
    use windows::Win32::Foundation::{HWND, LPARAM, RECT};
    use windows::Win32::Graphics::Gdi::{
        CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC, GetDIBits, ReleaseDC, SelectObject,
        BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS,
    };
    use windows::Win32::Storage::Xps::{PrintWindow, PRINT_WINDOW_FLAGS};
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetClassNameW, GetForegroundWindow, GetWindowRect, GetWindowThreadProcessId, IsWindowVisible,
    };

    fn line(ok: bool, what: &str, detail: impl std::fmt::Display) {
        println!("{} {what}: {detail}", if ok { "OK" } else { "NG" });
    }

    fn vd(hwnd: HWND) -> windows058::Win32::Foundation::HWND {
        windows058::Win32::Foundation::HWND(hwnd.0)
    }

    /// メモ帳のトップのウィンドウ
    fn notepads() -> Vec<isize> {
        unsafe extern "system" fn each(hwnd: HWND, list: LPARAM) -> windows::core::BOOL {
            let list = unsafe { &mut *(list.0 as *mut Vec<isize>) };
            let mut class = [0u16; 64];
            let len = unsafe { GetClassNameW(hwnd, &mut class) } as usize;
            if String::from_utf16_lossy(&class[..len]) == "Notepad" && unsafe { IsWindowVisible(hwnd) }.as_bool() {
                list.push(hwnd.0 as isize);
            }
            true.into()
        }
        let mut list: Vec<isize> = Vec::new();
        unsafe {
            let _ = EnumWindows(Some(each), LPARAM(&mut list as *mut _ as isize));
        }
        list
    }

    /// PrintWindow で撮って、真っ黒・真っ白でない画素の割合を返す
    fn shot(hwnd: HWND) -> Result<(i32, i32, f64), String> {
        unsafe {
            let mut rect = RECT::default();
            GetWindowRect(hwnd, &mut rect).map_err(|e| e.to_string())?;
            let (w, h) = (rect.right - rect.left, rect.bottom - rect.top);
            if w <= 0 || h <= 0 {
                return Err(format!("大きさが 0（{w}×{h}）"));
            }
            let screen = GetDC(None);
            let dc = CreateCompatibleDC(Some(screen));
            let bitmap = CreateCompatibleBitmap(screen, w, h);
            let old = SelectObject(dc, bitmap.into());
            let printed = PrintWindow(hwnd, dc, PRINT_WINDOW_FLAGS(2)).as_bool();
            let mut info = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: w,
                    biHeight: -h,
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB.0,
                    ..Default::default()
                },
                ..Default::default()
            };
            let mut pixels = vec![0u8; (w * h * 4) as usize];
            GetDIBits(dc, bitmap, 0, h as u32, Some(pixels.as_mut_ptr().cast()), &mut info, DIB_RGB_COLORS);
            SelectObject(dc, old);
            let _ = DeleteObject(bitmap.into());
            let _ = DeleteDC(dc);
            ReleaseDC(None, screen);
            if !printed {
                return Err("PrintWindow が失敗した".into());
            }
            let total = (w * h) as f64;
            let colored = pixels
                .chunks(4)
                .filter(|p| {
                    let sum = p[0] as u32 + p[1] as u32 + p[2] as u32;
                    sum > 30 && sum < 735
                })
                .count() as f64;
            Ok((w, h, colored / total))
        }
    }

    pub fn run() -> Result<(), String> {
        println!("Windows: {}", std::process::Command::new("cmd").args(["/c", "ver"]).output().map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string()).unwrap_or_default());

        // 0. 仮想デスクトップの API が使えるか
        let before_desktop = winvd::get_current_desktop().map_err(|e| format!("仮想デスクトップの API が使えない（{e:?}）"))?;
        let count = winvd::get_desktop_count().map_err(|e| format!("{e:?}"))?;
        line(true, "仮想デスクトップの API", format!("いまの数 {count}"));

        // 1. メモ帳を開く
        let before = notepads();
        let mut child = std::process::Command::new("notepad.exe").spawn().map_err(|e| e.to_string())?;
        let since = Instant::now();
        let hwnd = loop {
            if let Some(h) = notepads().into_iter().find(|h| !before.contains(h)) {
                break HWND(h as _);
            }
            if since.elapsed() > Duration::from_secs(10) {
                return Err("メモ帳のウィンドウが出なかった".into());
            }
            std::thread::sleep(Duration::from_millis(200));
        };
        std::thread::sleep(Duration::from_millis(800));
        let mut pid = 0u32;
        unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
        line(true, "メモ帳", format!("hwnd {:?} pid {pid}", hwnd.0));

        // 2. NEMU. 用の仮想デスクトップを作って、メモ帳を移す
        let nemu = winvd::create_desktop().map_err(|e| format!("仮想デスクトップを作れなかった（{e:?}）"))?;
        let _ = nemu.set_name("NEMU.");
        let moved = winvd::move_window_to_desktop(nemu, &vd(hwnd));
        line(moved.is_ok(), "メモ帳を NEMU. の仮想デスクトップに移す", format!("{moved:?}"));
        std::thread::sleep(Duration::from_millis(500));
        let now = winvd::get_current_desktop().map_err(|e| format!("{e:?}"))?;
        let same = now.get_id().ok() == before_desktop.get_id().ok();
        line(same, "使う人の画面（いまの仮想デスクトップ）は変わらない", "");
        let away = winvd::is_window_on_current_desktop(vd(hwnd)).map(|on| !on);
        line(away == Ok(true), "メモ帳は使う人の画面から消えた", format!("{away:?}"));
        let fg = unsafe { GetForegroundWindow() };
        line(fg != hwnd, "メモ帳は前に出ていない", format!("前のウィンドウ {:?}", fg.0));

        // 3. UI Automation で読んで、文字を入れる
        let automation = UIAutomation::new().map_err(|e| e.to_string())?;
        match automation.element_from_handle(uiautomation::types::Handle::from(hwnd.0 as isize)) {
            Ok(window) => {
                line(true, "UI Automation でウィンドウを読む", window.get_name().unwrap_or_default());
                let cond = automation
                    .create_property_condition(UIProperty::IsValuePatternAvailable, Variant::from(true), None)
                    .map_err(|e| e.to_string())?;
                match window.find_first(TreeScope::Descendants, &cond) {
                    Ok(edit) => {
                        let text = "NEMU. 仮想デスクトップのテスト";
                        let set = edit.get_pattern::<UIValuePattern>().and_then(|p| p.set_value(text));
                        let got = edit.get_pattern::<UIValuePattern>().and_then(|p| p.get_value()).unwrap_or_default();
                        line(set.is_ok() && got.contains(text), "UI Automation で文字を入れる", format!("{set:?} → 「{got}」"));
                    }
                    Err(e) => line(false, "文字を入れるところ（ValuePattern）", e),
                }
            }
            Err(e) => line(false, "UI Automation でウィンドウを読む", e),
        }

        // 4. PrintWindow で撮る
        match shot(hwnd) {
            Ok((w, h, ratio)) => line(ratio > 0.01, "PrintWindow で撮る", format!("{w}×{h}、色のある画素 {:.1}%", ratio * 100.0)),
            Err(e) => line(false, "PrintWindow で撮る", e),
        }

        // 5. 片づけ：メモ帳を閉じ（保存しない）、仮想デスクトップを消す
        let back = winvd::move_window_to_desktop(before_desktop, &vd(hwnd));
        line(back.is_ok(), "メモ帳を元の仮想デスクトップに戻す", format!("{back:?}"));
        let _ = std::process::Command::new("taskkill").args(["/PID", &pid.to_string(), "/F"]).output();
        let _ = child.kill();
        let removed = winvd::remove_desktop(nemu, before_desktop);
        line(removed.is_ok(), "NEMU. の仮想デスクトップを消す", format!("{removed:?}"));
        let after = winvd::get_desktop_count().map_err(|e| format!("{e:?}"))?;
        line(after == count, "仮想デスクトップの数が元に戻った", format!("{count} → {after}"));
        Ok(())
    }
}
