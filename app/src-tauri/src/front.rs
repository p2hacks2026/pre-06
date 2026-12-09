//! NEMU. のウィンドウ（チャットと設定）を、ほかのアプリのウィンドウより前に出す

use tauri::{AppHandle, WebviewWindow};

/// `window` をいちばん前に出してフォーカスする。
/// NEMU. の体のウィンドウはフォーカスを取らない（`focusable: false`）ので、NEMU. を右クリックしても
/// NEMU. は「前にあるアプリ」にならない。Windows はそのままだと、前にないアプリが開いたウィンドウを
/// 前に出させない（ほかのアプリのうしろに開く）。そこで、いま前にあるウィンドウのスレッドに入力をつないでから前に出す。
/// ずっと最前面にはしない（ほかのアプリを触ると、ふつうにうしろへ回る）
pub fn bring_to_front(app: &AppHandle, window: &WebviewWindow) {
    #[cfg(windows)]
    if let Ok(hwnd) = window.hwnd() {
        let hwnd = hwnd.0 as isize;
        // ウィンドウを作ったスレッド（メインスレッド）から頼む
        let done = app.run_on_main_thread(move || {
            win::raise(hwnd);
            win::force_front(hwnd);
        });
        if done.is_ok() {
            return;
        }
    }
    let _ = app;
    let _ = window.set_focus();
}

#[cfg(windows)]
pub mod win {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
    use windows::Win32::UI::WindowsAndMessaging::{
        BringWindowToTop, GetForegroundWindow, GetWindowThreadProcessId, SetForegroundWindow, SetWindowPos, HWND_NOTOPMOST,
        HWND_TOPMOST, SWP_NOMOVE, SWP_NOSIZE,
    };

    /// 重なりの順で、最前面でないウィンドウのいちばん上に置く（フォーカスを取れなくても、見えるところには来る）。
    /// いったん最前面にしてから戻すと、最前面でないウィンドウの中でいちばん上に残る
    pub fn raise(hwnd: isize) {
        let target = HWND(hwnd as _);
        unsafe {
            let _ = SetWindowPos(target, Some(HWND_TOPMOST), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE);
            let _ = SetWindowPos(target, Some(HWND_NOTOPMOST), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE);
        }
    }

    /// `hwnd` を前にしてフォーカスを渡す。前に出せたかを返す。
    /// 前にないアプリからの SetForegroundWindow は Windows に断られるので、
    /// いま前にあるウィンドウのスレッドに入力をつないでから頼む
    pub fn force_front(hwnd: isize) -> bool {
        let target = HWND(hwnd as _);
        unsafe {
            let me = GetCurrentThreadId();
            let theirs = GetWindowThreadProcessId(GetForegroundWindow(), None);
            let attached = theirs != 0 && theirs != me && AttachThreadInput(me, theirs, true).as_bool();
            let _ = BringWindowToTop(target);
            let set = SetForegroundWindow(target).as_bool();
            if attached {
                let _ = AttachThreadInput(me, theirs, false);
            }
            set
        }
    }
}
