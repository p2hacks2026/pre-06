use tauri::{ipc::Response, WebviewWindow};

#[tauri::command]
pub async fn glass_backdrop(window: WebviewWindow, enabled: bool) -> Response {
    #[cfg(target_os = "windows")]
    if window.label() == "settings" {
        return Response::new(windows_capture::frame(&window, enabled).unwrap_or_default());
    }
    let _ = (window, enabled);
    Response::new(Vec::<u8>::new())
}

#[cfg(target_os = "windows")]
mod windows_capture {
    use std::{ffi::c_void, mem::size_of, ptr, slice};
    use tauri::WebviewWindow;
    use windows::Win32::{
        Foundation::{HWND, POINT, RECT},
        Graphics::Gdi::{
            ClientToScreen, CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject,
            GdiFlush, GetDC, ReleaseDC, SelectObject, SetStretchBltMode, StretchBlt, BITMAPINFO,
            BITMAPINFOHEADER, DIB_RGB_COLORS, HALFTONE, HDC, HGDIOBJ, SRCCOPY,
        },
        UI::WindowsAndMessaging::{
            GetClientRect, GetForegroundWindow, GetWindowDisplayAffinity, IsIconic,
            SetWindowDisplayAffinity, WDA_EXCLUDEFROMCAPTURE, WDA_NONE,
        },
    };

    struct ScreenDc(HDC);
    impl Drop for ScreenDc {
        fn drop(&mut self) {
            unsafe { ReleaseDC(None, self.0) };
        }
    }

    struct MemoryDc(HDC);
    impl Drop for MemoryDc {
        fn drop(&mut self) {
            let _ = unsafe { DeleteDC(self.0) };
        }
    }

    struct Bitmap(HGDIOBJ);
    impl Drop for Bitmap {
        fn drop(&mut self) {
            let _ = unsafe { DeleteObject(self.0) };
        }
    }

    pub fn frame(window: &WebviewWindow, enabled: bool) -> Option<Vec<u8>> {
        let hwnd = HWND(window.hwnd().ok()?.0);
        // The capture is private to this WebView. Exclude this window so the
        // sampler sees through it without feeding the previous frame back in.
        unsafe {
            let mut affinity = WDA_NONE.0;
            let _ = GetWindowDisplayAffinity(hwnd, &mut affinity);
            if !enabled || GetForegroundWindow() != hwnd || IsIconic(hwnd).as_bool() {
                if affinity == WDA_EXCLUDEFROMCAPTURE.0 {
                    let _ = SetWindowDisplayAffinity(hwnd, WDA_NONE);
                }
                return None;
            }
            if affinity != WDA_EXCLUDEFROMCAPTURE.0 {
                SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE).ok()?;
                return None;
            }
        }
        sample_client_area(hwnd)
    }

    fn sample_client_area(hwnd: HWND) -> Option<Vec<u8>> {
        unsafe {
            let mut rect = RECT::default();
            GetClientRect(hwnd, &mut rect).ok()?;
            let mut origin = POINT::default();
            if !ClientToScreen(hwnd, &mut origin).as_bool() {
                return None;
            }
            let (width, height) = (rect.right, rect.bottom);
            if width <= 0 || height <= 0 {
                return None;
            }
            let longest = width.max(height).max(768);
            let sample_width = (width * 768 / longest).max(1);
            let sample_height = (height * 768 / longest).max(1);
            let screen = ScreenDc(GetDC(None));
            if screen.0.is_invalid() {
                return None;
            }
            let memory = MemoryDc(CreateCompatibleDC(Some(screen.0)));
            if memory.0.is_invalid() {
                return None;
            }
            let info = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: sample_width,
                    biHeight: -sample_height,
                    biPlanes: 1,
                    biBitCount: 32,
                    ..Default::default()
                },
                ..Default::default()
            };
            let mut pixels: *mut c_void = ptr::null_mut();
            let bitmap = CreateDIBSection(
                Some(screen.0), &info, DIB_RGB_COLORS, &mut pixels, None, 0,
            ).ok()?;
            let bitmap = Bitmap(HGDIOBJ(bitmap.0));
            if pixels.is_null() {
                return None;
            }
            let previous = SelectObject(memory.0, bitmap.0);
            if previous.is_invalid() {
                return None;
            }
            SetStretchBltMode(memory.0, HALFTONE);
            let copied = StretchBlt(
                memory.0, 0, 0, sample_width, sample_height, Some(screen.0), origin.x, origin.y,
                width, height, SRCCOPY,
            );
            let flushed = GdiFlush();
            SelectObject(memory.0, previous);
            if !copied.as_bool() || !flushed.as_bool() {
                return None;
            }
            // Binary IPC header (width, height), followed by top-down BGRA.
            let pixels = slice::from_raw_parts(
                pixels.cast::<u8>(), (sample_width * sample_height * 4) as usize,
            );
            let mut response = Vec::with_capacity(8 + pixels.len());
            response.extend(sample_width.to_le_bytes());
            response.extend(sample_height.to_le_bytes());
            response.extend_from_slice(pixels);
            Some(response)
        }
    }
}
