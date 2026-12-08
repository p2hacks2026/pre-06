//! 触らせないアプリ（#187）を、アプリを開く前にも見る（監査⑥）。
//! 開いたあとのウィンドウの一覧では外していたが、開くこと自体は止めていなかった。
//! ショートカットはその先の実行ファイルを、ファイルは Windows が開くのに使うアプリ（既定の関連付け）を調べて、
//! 触らせないアプリなら開かない。

// Windows のほかでは `screen.rs` が使わないので、使われない警告を出さない
#![cfg_attr(not(windows), allow(dead_code))]

use std::path::{Path, PathBuf};

/// `name`（アプリの名前・実行ファイルの名前・パス）が、触らせないアプリ（`chrome.exe` のような実行ファイルの名前）か
pub fn is_blocked(name: &str, blocked: &[String]) -> bool {
    let stem = |s: &str| {
        let s = s.trim().to_lowercase();
        let file = s.rsplit(['\\', '/']).next().unwrap_or(&s).to_string();
        file.trim_end_matches(".exe").to_string()
    };
    let name = stem(name);
    !name.is_empty() && blocked.iter().any(|b| stem(b) == name)
}

/// ショートカット（.lnk）の先の実行ファイルが、触らせないアプリか
pub fn shortcut_blocked(shortcut: &Path, blocked: &[String]) -> bool {
    !blocked.is_empty() && shortcut_target(shortcut).is_some_and(|exe| is_blocked(&exe.to_string_lossy(), blocked))
}

/// `file` を（アプリを指定せずに）開くと、触らせないアプリで開くことになるか
pub fn default_app_blocked(file: &Path, blocked: &[String]) -> bool {
    !blocked.is_empty() && default_app(file).is_some_and(|exe| is_blocked(&exe.to_string_lossy(), blocked))
}

#[cfg(windows)]
fn shortcut_target(shortcut: &Path) -> Option<PathBuf> {
    use std::os::windows::ffi::OsStrExt;
    use windows::core::{Interface, PCWSTR};
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, IPersistFile, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED,
        STGM_READ,
    };
    use windows::Win32::UI::Shell::{IShellLinkW, ShellLink};

    let path: Vec<u16> = shortcut.as_os_str().encode_wide().chain(Some(0)).collect();
    unsafe {
        // すでに COM を使っているスレッド（`screen.rs`）でも呼べるように、初期化できたときだけ片づける
        let owned = CoInitializeEx(None, COINIT_MULTITHREADED).is_ok();
        let target = (|| {
            let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).ok()?;
            link.cast::<IPersistFile>().ok()?.Load(PCWSTR(path.as_ptr()), STGM_READ).ok()?;
            let mut buffer = [0u16; 1024];
            link.GetPath(&mut buffer, std::ptr::null_mut(), 0).ok()?;
            from_wide(&buffer)
        })();
        if owned {
            CoUninitialize();
        }
        target
    }
}

#[cfg(windows)]
fn default_app(file: &Path) -> Option<PathBuf> {
    use windows::core::{HSTRING, PWSTR};
    use windows::Win32::UI::Shell::{AssocQueryStringW, ASSOCF_NONE, ASSOCSTR_EXECUTABLE};

    let ext = file.extension()?.to_string_lossy();
    let ext = HSTRING::from(format!(".{ext}"));
    let mut buffer = [0u16; 1024];
    let mut len = buffer.len() as u32;
    unsafe {
        AssocQueryStringW(ASSOCF_NONE, ASSOCSTR_EXECUTABLE, &ext, None, Some(PWSTR(buffer.as_mut_ptr())), &mut len)
            .ok()
            .ok()?;
    }
    from_wide(&buffer)
}

#[cfg(windows)]
fn from_wide(buffer: &[u16]) -> Option<PathBuf> {
    use std::os::windows::ffi::OsStringExt;
    let len = buffer.iter().position(|c| *c == 0).unwrap_or(buffer.len());
    (len > 0).then(|| PathBuf::from(std::ffi::OsString::from_wide(&buffer[..len])))
}

#[cfg(not(windows))]
fn shortcut_target(_shortcut: &Path) -> Option<PathBuf> {
    None
}

#[cfg(not(windows))]
fn default_app(_file: &Path) -> Option<PathBuf> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_exe_names_and_paths() {
        let blocked = vec!["Chrome.exe".to_string(), "musicbee".to_string()];
        assert!(is_blocked("chrome", &blocked));
        assert!(is_blocked("chrome.exe", &blocked));
        assert!(is_blocked(r"C:\Program Files\Google\Chrome\Application\chrome.exe", &blocked));
        assert!(is_blocked("MusicBee.exe", &blocked));
        assert!(!is_blocked("notepad", &blocked));
        assert!(!is_blocked("", &blocked));
        assert!(!is_blocked("chrome", &[]));
    }
}
