use std::{
    io,
    ptr::{null, null_mut},
    sync::{
        atomic::{AtomicUsize, Ordering},
        mpsc,
    },
    thread,
    time::Duration,
};
use windows_sys::{
    Win32::{
        Foundation::{HINSTANCE, HWND, LPARAM, LRESULT, POINT, WPARAM},
        Graphics::Gdi::{COLOR_WINDOW, GetSysColorBrush},
        System::LibraryLoader::GetModuleHandleW,
        UI::{
            HiDpi::{DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, SetProcessDpiAwarenessContext},
            WindowsAndMessaging::*,
        },
    },
    w,
};

const PLAN: u32 = WM_APP + 1;
const STATUS: isize = 3;
const BUTTONS: [&str; 2] = ["Weather", "Clock"];
const FORECAST_BUTTONS: [&str; 2] = ["Back", "Forecast details"];
static CLICK_ATTEMPT: AtomicUsize = AtomicUsize::new(0);
static CLICKS_RECEIVED: AtomicUsize = AtomicUsize::new(0);
static CLICK_LIMIT: AtomicUsize = AtomicUsize::new(1);

pub fn initialize_dpi() -> io::Result<()> {
    if unsafe { SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) } == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

pub struct TestWindow {
    window: isize,
    buttons: [isize; 2],
}

impl TestWindow {
    pub fn open(sequence: bool) -> io::Result<Self> {
        CLICK_LIMIT.store(if sequence { 2 } else { 1 }, Ordering::SeqCst);
        let (sender, receiver) = mpsc::sync_channel(1);
        thread::spawn(move || {
            let opened = create_window(sequence);
            let succeeded = opened.is_ok();
            if sender.send(opened).is_ok() && succeeded {
                // Win32 requires the window's owning thread to pump its messages.
                unsafe {
                    let mut message = MSG::default();
                    while GetMessageW(&mut message, null_mut(), 0, 0) > 0 {
                        TranslateMessage(&message);
                        DispatchMessageW(&message);
                    }
                }
            }
        });
        receiver
            .recv_timeout(Duration::from_secs(5))
            .map_err(io::Error::other)?
    }

    pub fn buttons(&self) -> [isize; 2] {
        self.buttons
    }

    pub fn verify_hit(&self, index: usize, x: i32, y: i32) -> io::Result<()> {
        let button = self.buttons[index] as HWND;
        let mut process = 0;
        let hit = unsafe { WindowFromPoint(POINT { x, y }) };
        let found_receiver =
            !hit.is_null() && unsafe { GetWindowThreadProcessId(hit, &mut process) } != 0;
        let our_process = found_receiver && process == std::process::id();
        // Check the actual receiver, including windows that could cover this point.
        if hit != button || !our_process || unsafe { GetParent(hit) } != self.window as HWND {
            let window_visible = unsafe { IsWindowVisible(self.window as HWND) } != 0;
            let _ = crate::record(
                "hit_rejected",
                &format!(
                    "x={x} y={y} window_visible={window_visible} found_receiver={found_receiver} our_process={our_process}"
                ),
            );
            return Err(io::Error::other(
                "The test button is covered or moved. Bring the test window to the front and try again.",
            ));
        }
        Ok(())
    }

    pub fn notify_plan(&self, x: i32, y: i32) -> io::Result<()> {
        if CLICK_ATTEMPT.load(Ordering::SeqCst) != 0
            || self.click_count() >= CLICK_LIMIT.load(Ordering::SeqCst)
        {
            return Err(io::Error::other("This run cannot accept another click."));
        }
        let mut acknowledged = 0;
        let sent = unsafe {
            SendMessageTimeoutW(
                self.window as HWND,
                PLAN,
                x as WPARAM,
                y as LPARAM,
                SMTO_ABORTIFHUNG | SMTO_ERRORONEXIT,
                1000,
                &mut acknowledged,
            )
        };
        if sent == 0 || acknowledged != 1 {
            return Err(io::Error::other(
                "The test window did not acknowledge the planned coordinates.",
            ));
        }
        Ok(())
    }

    pub fn begin_click(&self, index: usize, label: &str) -> io::Result<()> {
        if CLICK_LIMIT.load(Ordering::SeqCst) == 2 {
            let expected = [BUTTONS[0], FORECAST_BUTTONS[1]]
                .get(self.click_count())
                .copied();
            if expected != Some(label) {
                return Err(io::Error::other(
                    "Choose the button that advances the forecast test.",
                ));
            }
        }
        crate::record("click_dispatch", label)?;
        CLICK_ATTEMPT.store(index + 1, Ordering::SeqCst);
        Ok(())
    }

    pub fn click_count(&self) -> usize {
        CLICKS_RECEIVED.load(Ordering::SeqCst)
    }
}

fn create_window(sequence: bool) -> io::Result<TestWindow> {
    let class = w!("NemuIssue36TestWindow");
    unsafe {
        let instance = GetModuleHandleW(null());
        let window_class = WNDCLASSW {
            lpfnWndProc: Some(window_proc),
            hInstance: instance,
            hCursor: LoadCursorW(null_mut(), IDC_ARROW),
            hbrBackground: GetSysColorBrush(COLOR_WINDOW),
            lpszClassName: class,
            ..WNDCLASSW::default()
        };
        if RegisterClassW(&window_class) == 0 {
            return Err(io::Error::last_os_error());
        }
        let window = CreateWindowExW(
            0,
            class,
            w!("NEMU. Issue #36 - click test"),
            WS_OVERLAPPED | WS_CAPTION | WS_SYSMENU,
            CW_USEDEFAULT,
            CW_USEDEFAULT,
            420,
            195,
            null_mut(),
            null_mut(),
            instance,
            null(),
        );
        if window.is_null() {
            return Err(io::Error::last_os_error());
        }
        let buttons = [
            add_button(window, instance, 1, 20, BUTTONS[0]),
            add_button(window, instance, 2, 190, BUTTONS[1]),
        ];
        let status = CreateWindowExW(
            0,
            w!("STATIC"),
            w!("Waiting for the CLI"),
            WS_CHILD | WS_VISIBLE,
            20,
            87,
            350,
            25,
            window,
            STATUS as _,
            instance,
            null(),
        );
        if buttons.iter().any(|button| button.is_null()) || status.is_null() {
            let error = io::Error::last_os_error();
            DestroyWindow(window);
            return Err(error);
        }
        // The first ShowWindow call can inherit a hidden state from the MCP launcher.
        let layer = if sequence { HWND_TOPMOST } else { HWND_TOP };
        if SetWindowPos(
            window,
            layer,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW,
        ) == 0
        {
            let error = io::Error::last_os_error();
            DestroyWindow(window);
            return Err(error);
        }
        if IsWindowVisible(window) == 0 {
            DestroyWindow(window);
            return Err(io::Error::other(
                "The MCP process could not show the test window.",
            ));
        }
        SetForegroundWindow(window);
        Ok(TestWindow {
            window: window as isize,
            buttons: buttons.map(|button| button as isize),
        })
    }
}

fn add_button(parent: HWND, instance: HINSTANCE, id: isize, x: i32, text: &str) -> HWND {
    let label = wide(text);
    unsafe {
        CreateWindowExW(
            0,
            w!("BUTTON"),
            label.as_ptr(),
            WS_CHILD | WS_VISIBLE,
            x,
            25,
            150,
            44,
            parent,
            id as _,
            instance,
            null(),
        )
    }
}

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain([0]).collect()
}

unsafe extern "system" fn window_proc(
    window: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    match message {
        PLAN => {
            let point = format!("x={} y={}", wparam as i32, lparam as i32);
            if crate::record("plan_received", &point).is_err() {
                return 0;
            }
            let status = wide(&format!("Plan received ({point})"));
            unsafe {
                SetWindowTextW(GetDlgItem(window, STATUS as i32), status.as_ptr());
            }
            1
        }
        WM_COMMAND if wparam >> 16 == BN_CLICKED as usize && lparam != 0 => {
            let id = wparam & 0xffff;
            let completed = CLICKS_RECEIVED.load(Ordering::SeqCst);
            let sequence = CLICK_LIMIT.load(Ordering::SeqCst) == 2;
            let labels = if sequence && completed == 1 {
                FORECAST_BUTTONS
            } else {
                BUTTONS
            };
            if id == CLICK_ATTEMPT.load(Ordering::SeqCst)
                && let Some(label) = id.checked_sub(1).and_then(|index| labels.get(index))
                && crate::record("click_received", label).is_ok()
            {
                if sequence && completed == 0 {
                    for (index, next_label) in FORECAST_BUTTONS.iter().enumerate() {
                        let text = wide(next_label);
                        let button = unsafe { GetDlgItem(window, (index + 1) as i32) };
                        if unsafe { SetWindowTextW(button, text.as_ptr()) } == 0 {
                            return 0;
                        }
                    }
                    let _ = crate::record("screen_changed", "forecast options");
                }
                let status = wide(&format!("Clicked {label}"));
                unsafe {
                    SetWindowTextW(GetDlgItem(window, STATUS as i32), status.as_ptr());
                }
                CLICK_ATTEMPT.store(0, Ordering::SeqCst);
                CLICKS_RECEIVED.fetch_add(1, Ordering::SeqCst);
            }
            0
        }
        WM_DESTROY => {
            unsafe {
                PostQuitMessage(0);
            }
            0
        }
        _ => unsafe { DefWindowProcW(window, message, wparam, lparam) },
    }
}
