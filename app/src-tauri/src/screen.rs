//! 目とNEMU.の手のパーツの Windows 部分：ウィンドウの画面を UI Automation で読み、操作する。
//! はじめはどのウィンドウも読まない。AI が `list_windows` で選んだウィンドウを読む（#187。0 番の NEMU. 専用の Chrome は、選んだときに開く。
//! 設定画面の「触らせないアプリ」に入れたアプリは、一覧に出さず、読まない）。
//!
//! 操作は、本物のマウスカーソルとキーボードを使わないやり方を先に試す（#187。使う人が PC を使い続けられるように）：
//! - 専用の Chrome のページの中：DevTools Protocol（`cdp.rs`）で押す・打つ・Enter・スクロール。アドレスバーは `Page.navigate`
//! - ほかのアプリ・Chrome 自身のボタン：UI Automation の Invoke・Toggle・Select・Expand・既定の操作、文字は SetValue
//!   （空か短い1行のときだけ。長い文・複数行の文は消さずに、カーソルの位置に WM_CHAR で足す）、
//!   Enter はウィンドウに WM_KEYDOWN を送る、スクロールは ScrollPattern
//! - メディアキー：選んでいるアプリに Windows の再生コントロール（SMTC）で頼み、だめなら拡張キーの印つきのメディアキーを送る
//! - 最小化したウィンドウも一覧に出し、選んだら前に出さずに元の大きさに戻す
//!
//! どれも効かないときだけ `Done::NeedsMouse` を返し、呼んだ側（`ai.rs`）が本物のマウス・キーボードで行うかを決める。
//! UI Automation は `uiautomation`、本物のマウスとキーボードは `enigo`（#36 の試作 `prototypes/ai-action/` と同じ）。
//! UI Automation の要素はスレッドをまたげないので、`Screen` は作ったスレッドの中だけで使う（`hand.rs` のNEMU.の手のパーツのスレッド）。

use crate::perform::Point;

/// 画面の中の、押せるもの・入れられるもの
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct Item {
    /// AI が押すときに指す番号（`read` のたびに振り直す）
    pub id: usize,
    /// 種類（button、link、textbox、tab など）
    pub kind: &'static str,
    pub name: String,
    /// 入れられるもの（textbox）の、いま入っている文字
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value: Option<String>,
    /// 真ん中の点（画面の物理ピクセル）
    #[serde(skip)]
    pub at: Point,
    /// ページの中のものか（false なら、Chrome 自身のボタン・タブ・アドレスバー。ほかのアプリでは、いつも false）
    #[serde(skip)]
    pub in_page: bool,
}

/// AI が選べるウィンドウ
#[derive(Debug, Clone)]
pub struct Window {
    /// AI が `read_screen` で指す番号（`windows` のたびに振り直す）
    pub id: usize,
    /// アプリの実行ファイルの名前（chrome.exe、notepad.exe など）
    pub app: String,
    pub title: String,
    /// NEMU. が開いた専用の Chrome か
    pub nemu_chrome: bool,
    /// 最小化されているか（選ぶと、前に出さずに元の大きさに戻す）
    pub minimized: bool,
}

/// 操作のやり方の結果
#[cfg_attr(not(windows), allow(dead_code))]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Done {
    /// 本物のマウス・キーボードを使わずにできた
    Quietly,
    /// 本物のマウス・キーボードを使わないとできない（まだ何もしていない）
    NeedsMouse,
    /// 文字を、入っていた文を消さずにカーソルの位置に足した（長い文・複数行の文は、消すと戻せないので置きかえない）
    Added,
}

/// 画像の座標で押すときの押し方（`click_at`）
#[cfg_attr(not(windows), allow(dead_code))]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ClickKind {
    Left,
    Double,
    Right,
}

/// AI に見せる画像の長いほうの辺の最大（大きいと AI に渡すのが重くなる）
#[cfg_attr(not(windows), allow(dead_code))]
const SHOT_MAX: u32 = 1280;

/// スクロールの向き
#[derive(Debug, Clone, Copy)]
pub enum Wheel {
    Up,
    Down,
}

/// AI が押すキー（`press_key`）。名前は小文字で、`ctrl+f` のように + でつなぐ
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KeySpec {
    pub ctrl: bool,
    pub alt: bool,
    pub shift: bool,
    pub key: BaseKey,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BaseKey {
    /// 再生・次の曲・音量などのメディアキー（Windows の仮想キーコード）。どのウィンドウにも向けずに押す
    Media(u16),
    /// Enter・矢印・F1 などの名前のあるキー（Windows の仮想キーコード）
    Named(u16),
    /// 1文字
    Char(char),
}

impl KeySpec {
    /// Ctrl・Alt・Shift といっしょに押すか
    pub fn has_modifiers(&self) -> bool {
        self.ctrl || self.alt || self.shift
    }
}

/// メディアキーの名前と仮想キーコード
const MEDIA_KEYS: [(&str, u16); 7] = [
    ("play_pause", 0xB3),
    ("next_track", 0xB0),
    ("prev_track", 0xB1),
    ("stop", 0xB2),
    ("volume_up", 0xAF),
    ("volume_down", 0xAE),
    ("mute", 0xAD),
];

/// 名前のあるキーと仮想キーコード
const NAMED_KEYS: [(&str, u16); 14] = [
    ("enter", 0x0D),
    ("tab", 0x09),
    ("escape", 0x1B),
    ("esc", 0x1B),
    ("space", 0x20),
    ("backspace", 0x08),
    ("delete", 0x2E),
    ("up", 0x26),
    ("down", 0x28),
    ("left", 0x25),
    ("right", 0x27),
    ("home", 0x24),
    ("end", 0x23),
    ("pageup", 0x21),
];

/// `press_key` のキーの名前を読む
pub fn parse_key(text: &str) -> Result<KeySpec, String> {
    let text = text.trim().to_lowercase();
    let mut spec = KeySpec { ctrl: false, alt: false, shift: false, key: BaseKey::Char(' ') };
    let parts: Vec<&str> = if text == "+" { vec!["+"] } else { text.split('+').map(str::trim).collect() };
    let (last, mods) = parts.split_last().ok_or("キーが空っぽ")?;
    for m in mods {
        match *m {
            "ctrl" | "control" => spec.ctrl = true,
            "alt" => spec.alt = true,
            "shift" => spec.shift = true,
            other => return Err(format!("知らないキー「{other}」。ctrl・alt・shift と組み合わせる")),
        }
    }
    let name = *last;
    spec.key = if let Some((_, vk)) = MEDIA_KEYS.iter().find(|(n, _)| *n == name) {
        BaseKey::Media(*vk)
    } else if let Some((_, vk)) = NAMED_KEYS.iter().find(|(n, _)| *n == name) {
        BaseKey::Named(*vk)
    } else if name == "pagedown" {
        BaseKey::Named(0x22)
    } else if let Some(n) = name.strip_prefix('f').and_then(|n| n.parse::<u16>().ok()).filter(|n| (1..=12).contains(n)) {
        BaseKey::Named(0x6F + n)
    } else {
        let mut chars = name.chars();
        match (chars.next(), chars.next()) {
            (Some(c), None) => BaseKey::Char(c),
            _ => return Err(format!("知らないキー「{name}」")),
        }
    };
    if matches!(spec.key, BaseKey::Media(_)) && spec.has_modifiers() {
        return Err("メディアキーは ctrl などと組み合わせない".into());
    }
    Ok(spec)
}

/// アプリの名前 `candidate` が、探している名前 `want`（小文字）にどれだけ近いか。
/// 0：同じ、1：で始まる、2：をふくむ。合わなければ None（アンインストールの案内なども選ばない）
fn name_rank(candidate: &str, want: &str) -> Option<u8> {
    let candidate = candidate.to_lowercase();
    if candidate.contains("uninstall") || candidate.contains("アンインストール") {
        return None;
    }
    if candidate == want {
        Some(0)
    } else if candidate.starts_with(want) {
        Some(1)
    } else if candidate.contains(want) {
        Some(2)
    } else {
        None
    }
}

/// `names` のうち、`name` にいちばん近いものの番号（`find_shortcut` と同じ決め方）
#[cfg_attr(not(windows), allow(dead_code))]
pub fn best_name(names: &[String], name: &str) -> Option<usize> {
    let want = name.trim().to_lowercase();
    if want.is_empty() {
        return None;
    }
    names
        .iter()
        .enumerate()
        .filter_map(|(i, n)| name_rank(n, &want).map(|rank| (rank, n.chars().count(), i)))
        .min()
        .map(|(_, _, i)| i)
}

#[cfg_attr(not(windows), allow(dead_code))]
/// スタートメニューとデスクトップのショートカット（.lnk）から、`name` のアプリを探す。
/// 名前がいちばん近いもの（同じ名前 → 名前で始まる → 名前をふくむ、の順。同じなら短いほう）を返す
pub fn find_shortcut(dirs: &[std::path::PathBuf], name: &str) -> Option<std::path::PathBuf> {
    let want = name.trim().to_lowercase();
    if want.is_empty() {
        return None;
    }
    let mut found: Vec<(u8, usize, std::path::PathBuf)> = Vec::new();
    let mut stack: Vec<std::path::PathBuf> = dirs.to_vec();
    let mut seen = 0;
    while let Some(dir) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            seen += 1;
            if seen > 20_000 {
                break;
            }
            let path = entry.path();
            if path.is_dir() {
                stack.push(path);
                continue;
            }
            if !path.extension().is_some_and(|e| e.eq_ignore_ascii_case("lnk")) {
                continue;
            }
            let stem = path.file_stem().map(|s| s.to_string_lossy().to_lowercase()).unwrap_or_default();
            if let Some(rank) = name_rank(&stem, &want) {
                found.push((rank, stem.chars().count(), path));
            }
        }
    }
    found.into_iter().min_by_key(|(rank, len, _)| (*rank, *len)).map(|(_, _, path)| path)
}

#[cfg_attr(not(windows), allow(dead_code))]
/// ショートカットを探すフォルダ（スタートメニューとデスクトップ）
pub fn shortcut_dirs() -> Vec<std::path::PathBuf> {
    let mut dirs = Vec::new();
    for (var, sub) in [
        ("ProgramData", r"Microsoft\Windows\Start Menu\Programs"),
        ("APPDATA", r"Microsoft\Windows\Start Menu\Programs"),
        ("USERPROFILE", "Desktop"),
        ("PUBLIC", "Desktop"),
    ] {
        if let Some(base) = std::env::var_os(var) {
            dirs.push(std::path::PathBuf::from(base).join(sub));
        }
    }
    dirs
}

/// 音楽・動画のファイルの拡張子（`open_files` でフォルダを渡されたとき、中のこれだけを渡す）
const MEDIA_EXTENSIONS: [&str; 16] = [
    "mp3", "flac", "m4a", "aac", "wav", "ogg", "opus", "wma", "alac", "ape", "aiff", "mp4", "m4v", "mkv", "webm", "mov",
];

fn extension(path: &std::path::Path) -> String {
    path.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default()
}

/// `roots` の下から、名前（root からの道のり）に `query` の言葉がぜんぶ入っているファイル・フォルダを探す（大文字小文字は区別しない）。
/// 浅いもの・フォルダを先に、`limit` 個まで。隠しフォルダ（. で始まる）には入らない。数えすぎないよう、見るのは 5 万個まで
pub fn find_files(roots: &[std::path::PathBuf], query: &str, limit: usize) -> Vec<std::path::PathBuf> {
    let words: Vec<String> = query.split_whitespace().map(str::to_lowercase).collect();
    if words.is_empty() {
        return Vec::new();
    }
    let mut found: Vec<(usize, bool, std::path::PathBuf)> = Vec::new();
    let mut seen = 0usize;
    for root in roots {
        let mut queue = std::collections::VecDeque::from([(root.clone(), 0usize)]);
        while let Some((dir, depth)) = queue.pop_front() {
            let Ok(entries) = std::fs::read_dir(&dir) else { continue };
            for entry in entries.flatten() {
                seen += 1;
                if seen > 50_000 {
                    break;
                }
                let path = entry.path();
                let name = entry.file_name().to_string_lossy().to_string();
                if name.starts_with('.') {
                    continue;
                }
                let is_dir = entry.file_type().is_ok_and(|t| t.is_dir());
                let relative = path.strip_prefix(root).unwrap_or(&path).to_string_lossy().to_lowercase();
                // 言葉がぜんぶ入っていて、最後の言葉はこのものの名前に入っている（親のフォルダだけに合うものは、親を返す）
                let last = words.last().map(String::as_str).unwrap_or("");
                if words.iter().all(|w| relative.contains(w.as_str())) && name.to_lowercase().contains(last) {
                    found.push((depth, !is_dir, path.clone()));
                }
                if is_dir && depth < 8 {
                    queue.push_back((path, depth + 1));
                }
            }
        }
    }
    found.sort_by(|a, b| (a.0, a.1, &a.2).cmp(&(b.0, b.1, &b.2)));
    found.into_iter().take(limit).map(|(_, _, p)| p).collect()
}

/// 渡すファイルにする。フォルダは、中（3 段下まで）の音楽・動画のファイルを名前の順に。なければフォルダのまま。多くても 500 個
pub fn media_files(paths: &[std::path::PathBuf]) -> Vec<std::path::PathBuf> {
    fn walk(dir: &std::path::Path, depth: usize, out: &mut Vec<std::path::PathBuf>) {
        let Ok(entries) = std::fs::read_dir(dir) else { return };
        let mut entries: Vec<_> = entries.flatten().map(|e| e.path()).collect();
        entries.sort();
        for path in entries {
            if path.is_dir() {
                if depth < 3 {
                    walk(&path, depth + 1, out);
                }
            } else if MEDIA_EXTENSIONS.contains(&extension(&path).as_str()) {
                out.push(path);
            }
        }
    }
    let mut files = Vec::new();
    for path in paths {
        if path.is_dir() {
            let mut inside = Vec::new();
            walk(path, 0, &mut inside);
            if inside.is_empty() {
                files.push(path.clone());
            }
            files.extend(inside);
        } else {
            files.push(path.clone());
        }
    }
    files.truncate(500);
    files
}

#[cfg(windows)]
pub use windows_impl::{fullscreen_app_running, Screen};
#[cfg(windows)]
pub(crate) use windows_impl::hide_current_cursor;

#[cfg(not(windows))]
pub use stub::{fullscreen_app_running, Screen};

#[cfg(windows)]
mod windows_impl {

    use enigo::{Axis, Button, Coordinate, Direction, Enigo, Key, Keyboard, Mouse, Settings};
    use uiautomation::core::UICondition;
    use uiautomation::patterns::{
        UIExpandCollapsePattern, UIInvokePattern, UILegacyIAccessiblePattern, UIScrollPattern, UISelectionItemPattern,
        UITogglePattern, UIValuePattern,
    };
    use uiautomation::types::{ControlType, Rect, ScrollAmount, TreeScope, UIProperty};
    use uiautomation::variants::Variant;
    use uiautomation::{UIAutomation, UIElement};

    use super::{Done, Item, Point, Wheel, Window};
    use crate::blocked::is_blocked;
    use crate::cdp::Cdp;

    /// AI に見せる要素の最大数（多すぎると読むのが遅く、AI に渡す文も長くなる）
    const MAX_ITEMS: usize = 150;

    /// 見せる種類と、AI に伝える名前
    const KINDS: [(ControlType, &str); 13] = [
        (ControlType::Button, "button"),
        (ControlType::SplitButton, "button"),
        (ControlType::Hyperlink, "link"),
        (ControlType::Edit, "textbox"),
        (ControlType::Document, "textbox"),
        (ControlType::ComboBox, "combobox"),
        (ControlType::TabItem, "tab"),
        (ControlType::MenuItem, "menuitem"),
        (ControlType::ListItem, "listitem"),
        (ControlType::TreeItem, "treeitem"),
        (ControlType::DataItem, "item"),
        (ControlType::CheckBox, "checkbox"),
        (ControlType::RadioButton, "radio"),
    ];

    pub struct Screen {
        automation: UIAutomation,
        /// NEMU. が開いた専用の Chrome のプロセス
        chrome_pid: u32,
        /// いま読んでいるウィンドウのプロセス
        pid: u32,
        window: UIElement,
        condition: UICondition,
        /// 「NEMU.」の仮想デスクトップに移したウィンドウを読む条件（見えていないことになるので、画面の外かを見ない）
        any_place: UICondition,
        /// ページの中身（Document）を探す条件
        document: UICondition,
        /// 裏で操作するときの「NEMU.」の仮想デスクトップ（`vdesk.rs`）。None なら使う人の画面のまま
        place: Option<crate::vdesk::Away>,
        /// 最後に読んだ要素（`Item::id` の順）
        last: Vec<(UIElement, Item)>,
        /// 最後に一覧にしたウィンドウ（`Window::id` の順）と、そのハンドル・プロセス
        listed: Vec<(TopWindow, Window)>,
        /// 専用の Chrome への DevTools Protocol の接続
        cdp: Option<Cdp>,
        /// ウィンドウを選んだか（はじめは何も選んでいない。AI が `list_windows` で選ぶ）
        chosen: bool,
        /// スタートと検索は別のウィンドウなので、この間だけ前面に出た方を読み直す。
        launcher: bool,
        /// 最後に撮ったウィンドウの画像の、画面での左上と縮めた割合（画像の座標 ÷ 割合 ＋ 左上 ＝ 画面の座標）
        shot_frame: Option<(i32, i32, f64)>,
        /// 最後に読んだときのウィンドウのタイトル。専用の Chrome でタブが変わっていたら、読んだ場所を押さない
        read_title: String,
        /// このスレッドの COM の初期化。UI Automation のものを全部手放してから片づけるので、いちばん最後に置く
        _com: Com,
    }

    /// COM を初期化し、なくなるときに片づける（CoInitializeEx と CoUninitialize を1回ずつ）
    struct Com;

    impl Com {
        fn new() -> Result<Self, String> {
            use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};
            // uiautomation の UIAutomation::new と同じ形。すでに同じ形で初期化済み（S_FALSE）でも、片づけは1回いる
            unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.ok().map_err(err)?;
            Ok(Com)
        }
    }

    impl Drop for Com {
        fn drop(&mut self) {
            unsafe { windows::Win32::System::Com::CoUninitialize() };
        }
    }

    impl Screen {
        /// まだどのウィンドウも選んでいない状態で始める
        pub fn new() -> Result<Self, String> {
            let com = Com::new()?;
            let automation = client()?;
            let window = automation.get_root_element().map_err(err)?;
            let onscreen = automation
                .create_property_condition(UIProperty::IsOffscreen, Variant::from(false), None)
                .map_err(err)?;
            let mut kinds: Option<UICondition> = None;
            for (kind, _) in KINDS {
                let one = automation
                    .create_property_condition(UIProperty::ControlType, Variant::from(kind as i32), None)
                    .map_err(err)?;
                kinds = Some(match kinds {
                    Some(all) => automation.create_or_condition(all, one).map_err(err)?,
                    None => one,
                });
            }
            let kinds = kinds.expect("KINDS は空でない");
            let any_place = automation.create_and_condition(kinds.clone(), automation.create_true_condition().map_err(err)?).map_err(err)?;
            let condition = automation.create_and_condition(onscreen, kinds).map_err(err)?;
            let document = automation
                .create_property_condition(UIProperty::ControlType, Variant::from(ControlType::Document as i32), None)
                .map_err(err)?;
            Ok(Self {
                _com: com,
                automation,
                chrome_pid: 0,
                pid: 0,
                window,
                condition,
                any_place,
                document,
                place: None,
                last: Vec::new(),
                listed: Vec::new(),
                cdp: None,
                chosen: false,
                launcher: false,
                shot_frame: None,
                read_title: String::new(),
            })
        }

        /// NEMU. が開いた専用の Chrome（`pid`）を覚える
        pub fn set_chrome(&mut self, pid: u32) {
            self.chrome_pid = pid;
        }

        /// 裏で操作するか（`ai.rs` の `behind`）。裏なら、選んだウィンドウを「NEMU.」の仮想デスクトップに移して操作する
        /// （外部監査 差2）。裏でなくなったら（全身で本物のマウスを使う）、移したウィンドウを使う人の画面に戻す
        pub fn go_away(&mut self, on: bool) {
            if on {
                if self.place.is_none() {
                    self.place = crate::vdesk::Away::begin();
                }
                // 使う人がいま前に出しているウィンドウを覚えておく（移したあとに前に戻すため。いま選んでいるウィンドウは除く）
                let chosen = if self.chosen { self.hwnd().map(|h| h.0 as isize).unwrap_or(0) } else { 0 };
                if let Some(place) = self.place.as_mut() {
                    place.note_front(chosen);
                }
                self.take_window();
            } else if let Some(place) = self.place.as_mut() {
                place.bring_back();
            }
        }

        /// 「代わりにやる」：移したウィンドウを使う人の画面に戻して、いま選んでいるウィンドウを前に出す
        pub fn hand_over(&mut self) {
            self.go_away(false);
            if self.chosen {
                let _ = self.front();
            }
        }

        /// いま選んでいるウィンドウを「NEMU.」の仮想デスクトップに移す（裏で操作していて、まだ移していなければ）。
        /// スタートメニューは Windows のものなので移さない
        fn take_window(&mut self) {
            if !self.chosen || self.launcher {
                return;
            }
            let Ok(hwnd) = self.hwnd() else { return };
            if let Some(place) = self.place.as_mut() {
                place.take(hwnd.0 as isize);
            }
        }

        /// いま選んでいるウィンドウを、「NEMU.」の仮想デスクトップに移しているか
        fn away(&self) -> bool {
            match (self.place.as_ref(), self.hwnd()) {
                (Some(place), Ok(hwnd)) => place.has(hwnd.0 as isize),
                _ => false,
            }
        }

        /// 実機の実験（`vdesk.rs` の probe_away）用
        #[cfg(test)]
        pub fn away_for_probe(&self) -> bool {
            self.away()
        }

        /// 実機の実験用：最後に前を戻したときの様子
        #[cfg(test)]
        pub fn front_note_for_probe(&self) -> String {
            self.place.as_ref().map(|p| p.last_front.clone()).unwrap_or_default()
        }

        /// 「NEMU.」の仮想デスクトップに移したウィンドウ（ハンドルの数値）
        fn moved(&self) -> Vec<isize> {
            self.place.as_ref().map(|p| p.windows()).unwrap_or_default()
        }

        /// 専用の Chrome をもう開いたか
        pub fn has_chrome(&self) -> bool {
            self.chrome_pid != 0
        }

        /// これから専用の Chrome を読む・操作する
        pub fn use_chrome(&mut self) -> Result<(), String> {
            self.window = find_window(&self.automation, self.chrome_pid, &self.moved())?;
            self.pid = self.chrome_pid;
            self.chosen = true;
            self.launcher = false;
            self.last.clear();
            self.take_window();
            Ok(())
        }

        pub fn start_button(&self, blocked: &[String]) -> Result<Point, String> {
            let (_, at) = self.start_target(blocked)?;
            Ok(at)
        }

        fn start_target(&self, blocked: &[String]) -> Result<(u32, Point), String> {
            use windows::core::{w, PCWSTR};
            use windows::Win32::UI::WindowsAndMessaging::FindWindowW;
            let taskbar = unsafe { FindWindowW(w!("Shell_TrayWnd"), PCWSTR::null()) }
                .map_err(|_| "Windows のタスクバーが見つからない".to_string())?;
            let root = self.automation.element_from_handle(taskbar.into()).map_err(err)?;
            let condition = self.automation.create_property_condition(
                UIProperty::AutomationId, Variant::from("StartButton"), None,
            ).map_err(err)?;
            let start = root.find_first(TreeScope::Descendants, &condition)
                .map_err(|_| "タスクバーに表示中のスタートボタンが見つからない".to_string())?;
            let pid = start.get_process_id().map_err(err)?;
            if is_blocked(&process_name(pid), blocked) || start.is_offscreen().unwrap_or(true) {
                return Err("スタートボタンは現在操作できない".into());
            }
            let rect = start.get_bounding_rectangle().map_err(err)?;
            if rect.get_width() <= 0 || rect.get_height() <= 0 {
                return Err("スタートボタンの位置を取得できなかった".into());
            }
            Ok((pid, center(&rect)))
        }

        pub fn click_start(&mut self, at: Point, blocked: &[String]) -> Result<(), String> {
            let (pid, current) = self.start_target(blocked)?;
            if current != at {
                return Err("押す動きの途中でスタートボタンが移動した".into());
            }
            // タスクバーをフォーカスし直さず、手が届いた位置を押す。
            self.click_on_owner(at, super::ClickKind::Left, pid)?;
            self.launcher = true;
            let until = std::time::Instant::now() + std::time::Duration::from_secs(3);
            loop {
                if self.refresh_launcher(blocked)? {
                    return Ok(());
                }
                if std::time::Instant::now() >= until {
                    self.launcher = false;
                    return Err("スタートボタンを押したがスタートメニューの表示を確認できなかった".into());
                }
                std::thread::sleep(std::time::Duration::from_millis(100));
            }
        }

        fn refresh_launcher(&mut self, blocked: &[String]) -> Result<bool, String> {
            use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};
            let hwnd = unsafe { GetForegroundWindow() };
            let mut pid = 0;
            unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
            let app = process_name(pid);
            if !["StartMenuExperienceHost.exe", "SearchHost.exe", "SearchApp.exe"]
                .iter().any(|name| app.eq_ignore_ascii_case(name))
            {
                return Ok(false);
            }
            if is_blocked(&app, blocked) {
                return Err("スタートメニューが操作対象から除外されている".into());
            }
            if !self.chosen || self.pid != pid || self.hwnd().ok() != Some(hwnd) {
                self.window = self.automation.element_from_handle(hwnd.into()).map_err(err)?;
                self.pid = pid;
                self.chosen = true;
                self.last.clear();
                self.shot_frame = None;
            }
            Ok(true)
        }

        pub fn launcher_active(&self) -> bool {
            self.launcher
        }

        pub fn refresh_start_search(&mut self, blocked: &[String]) -> Result<bool, String> {
            if !self.launcher {
                return Ok(false);
            }
            self.refresh_launcher(blocked)
        }

        /// `name` のアプリを、スタートメニューかデスクトップのショートカットから開き、そのウィンドウをこれから読む・操作する。
        /// 開いたアプリの名前とウィンドウのタイトルを返す
        pub fn open_app(&mut self, name: &str, blocked: &[String]) -> Result<String, String> {
            // 触らせないアプリは、開く前に止める（監査⑥）。名前・ショートカットの先の実行ファイルで見る
            const BLOCKED: &str = "そのアプリは、使う人が「触らせない」にしている";
            if is_blocked(name, blocked) {
                return Err(BLOCKED.into());
            }
            self.windows(blocked)?;
            let before: Vec<u32> = self.listed.iter().map(|(t, _)| t.pid).collect();
            // 開き方は3つ：スタートメニュー・デスクトップのショートカット → スタートメニューのアプリ一覧（ストアのアプリもふくむ）
            // → 名前のまま（notepad・calc のように、Windows が名前で見つけられるもの）
            let stem = if let Some(shortcut) = super::find_shortcut(&super::shortcut_dirs(), name) {
                if crate::blocked::shortcut_blocked(&shortcut, blocked) {
                    return Err(BLOCKED.into());
                }
                if !shell_open(shortcut.as_os_str()) {
                    return Err(format!("「{}」を開けなかった", shortcut.display()));
                }
                shortcut.file_stem().map(|s| s.to_string_lossy().to_lowercase()).unwrap_or_default()
            } else if let Some((app_name, app_id)) = start_app(name) {
                if !shell_open(std::ffi::OsStr::new(&format!("shell:AppsFolder\\{app_id}"))) {
                    return Err(format!("「{app_name}」を開けなかった"));
                }
                app_name.to_lowercase()
            } else if shell_open(std::ffi::OsStr::new(name.trim())) {
                name.trim().to_lowercase()
            } else {
                return Err(format!("「{name}」のアプリが、スタートメニューにもデスクトップにも見つからない"));
            };
            // ウィンドウが出るまで待つ。名前が合うウィンドウか、新しく出たウィンドウを選ぶ
            let want = name.trim().to_lowercase();
            let since = std::time::Instant::now();
            while since.elapsed() < std::time::Duration::from_secs(15) {
                std::thread::sleep(std::time::Duration::from_millis(700));
                self.windows(blocked)?;
                let matches = |w: &Window| {
                    let app = w.app.to_lowercase();
                    let title = w.title.to_lowercase();
                    app.contains(&want) || title.contains(&want) || app.contains(&stem) || title.contains(&stem)
                };
                let hit = self.listed.iter().find(|(_, w)| matches(w)).or_else(|| {
                    self.listed
                        .iter()
                        .find(|(t, _)| !before.contains(&t.pid))
                });
                if let Some((_, w)) = hit {
                    let w = w.clone();
                    self.switch(w.id, blocked)?;
                    return Ok(format!("{} \"{}\"", w.app, w.title));
                }
            }
            Err(format!("「{stem}」を開いたが、ウィンドウが見つからなかった。list_windows で探して"))
        }

        /// `files` を、`app`（アプリの名前。なければファイルごとに決まっているアプリ）で開く。
        /// app が開いていればその実行ファイルに、なければスタートメニュー・デスクトップのショートカットに渡す。
        /// 開いたら、そのアプリのウィンドウに切りかえる
        pub fn open_files(&mut self, files: &[std::path::PathBuf], app: Option<&str>, blocked: &[String]) -> Result<String, String> {
            use std::os::windows::ffi::OsStrExt;
            let Some(app) = app.map(str::trim).filter(|a| !a.is_empty()) else {
                // ファイルの種類ごとに Windows が開くアプリが、触らせないアプリなら開かない（監査⑥）
                if let Some(file) = files.iter().take(5).find(|f| crate::blocked::default_app_blocked(f, blocked)) {
                    return Err(format!("「{}」を開くアプリは、使う人が「触らせない」にしている", file.display()));
                }
                for file in files.iter().take(5) {
                    if !shell_open(file.as_os_str()) {
                        return Err(format!("「{}」を開けなかった", file.display()));
                    }
                }
                return Ok(format!("{} 個のファイルを開いた", files.len().min(5)));
            };
            if is_blocked(app, blocked) {
                return Err("そのアプリは、使う人が「触らせない」にしている".into());
            }
            self.windows(blocked)?;
            let want = app.to_lowercase();
            let want = want.trim_end_matches(".exe");
            let running = self
                .listed
                .iter()
                .find(|(_, w)| w.app.to_lowercase().trim_end_matches(".exe").contains(want))
                .map(|(t, _)| process_path(t.pid))
                .filter(|p| !p.is_empty());
            // ファイルの数が多いと、コマンドの長さ（32,767 文字）を超えるので、収まるところまで
            let mut args: Vec<&std::path::PathBuf> = Vec::new();
            let mut length = 0usize;
            for file in files {
                length += file.as_os_str().encode_wide().count() + 3;
                if length > 30_000 {
                    break;
                }
                args.push(file);
            }
            if let Some(exe) = running {
                crate::chrome::hidden(std::process::Command::new(&exe))
                    .args(&args)
                    .spawn()
                    .map_err(|e| format!("{app} にファイルを渡せなかった: {e}"))?;
            } else {
                let shortcut = super::find_shortcut(&super::shortcut_dirs(), app)
                    .ok_or_else(|| format!("「{app}」が開いていなくて、スタートメニューにも見つからない"))?;
                if crate::blocked::shortcut_blocked(&shortcut, blocked) {
                    return Err("そのアプリは、使う人が「触らせない」にしている".into());
                }
                let params = args.iter().map(|a| format!("\"{}\"", a.display())).collect::<Vec<_>>().join(" ");
                if !shell_open_with(shortcut.as_os_str(), std::ffi::OsStr::new(&params)) {
                    return Err(format!("「{}」を開けなかった", shortcut.display()));
                }
            }
            // アプリのウィンドウに切りかえる（出るまで少し待つ）
            for _ in 0..10 {
                std::thread::sleep(std::time::Duration::from_millis(500));
                self.windows(blocked)?;
                let hit = self
                    .listed
                    .iter()
                    .find(|(_, w)| w.app.to_lowercase().trim_end_matches(".exe").contains(want))
                    .map(|(_, w)| w.id);
                if let Some(id) = hit {
                    self.switch(id, blocked)?;
                    break;
                }
            }
            Ok(format!("{} 個のファイルを {app} に渡した", args.len()))
        }

        /// いま選んでいるアプリが音を出しているか（0.6 秒測る）。音を出すアプリでなければ（音のセッションがなければ）None
        pub fn sound(&self) -> Option<bool> {
            if !self.chosen {
                return None;
            }
            loudness(self.pid, 6).map(|v| v > 0.001)
        }

        /// 専用の Chrome を DevTools Protocol で動かせるようにする
        pub fn use_cdp(&mut self, cdp: Cdp) {
            self.cdp = Some(cdp);
        }

        /// いま読んでいるのが、NEMU. が開いた専用の Chrome か
        pub fn on_nemu_chrome(&self) -> bool {
            self.pid == self.chrome_pid
        }

        /// ウィンドウのタイトル（Chrome なら、ふつうはページのタイトル）
        pub fn title(&self) -> String {
            if !self.chosen {
                return String::new();
            }
            self.window.get_name().unwrap_or_default()
        }

        /// いま読んでいるアプリの名前（chrome.exe など）
        pub fn app_name(&self) -> String {
            process_name(self.pid)
        }

        /// デスクトップに出ているウィンドウの一覧。`blocked` のアプリ（実行ファイルの名前）と NEMU. 自身は入れない。
        /// 0 番はいつも NEMU. 専用の Chrome（まだ開いていなければ、選んだときに開く）
        pub fn windows(&mut self, blocked: &[String]) -> Result<Vec<Window>, String> {
            // ウィンドウは Win32 で数える。UI Automation で1つずつ聞くと、固まりかけのアプリ（LINE など）に待たされて、
            // 実機で一覧に数秒かかり、アプリを開いて待つあいだ（何度も一覧にする）が 20 秒を超えた
            let mut listed = Vec::new();
            for top in top_windows_with(&self.moved()) {
                if top.pid == std::process::id() || (self.chrome_pid != 0 && top.pid == self.chrome_pid) {
                    continue;
                }
                let app = process_name(top.pid);
                if is_blocked(&app, blocked) {
                    continue;
                }
                let window = Window {
                    id: listed.len() + 1,
                    app,
                    title: clip(&top.title, 80),
                    nemu_chrome: false,
                    minimized: top.minimized,
                };
                listed.push((top, window));
            }
            let chrome = Window {
                id: 0,
                app: "chrome.exe".into(),
                title: if self.has_chrome() {
                    find_window(&self.automation, self.chrome_pid, &self.moved())
                        .and_then(|w| w.get_name().map_err(err))
                        .map(|t| clip(&t, 80))
                        .unwrap_or_default()
                } else {
                    "（まだ開いていない。Web のページを見る・操作するときに選ぶと開く）".into()
                },
                nemu_chrome: true,
                minimized: false,
            };
            let mut windows = vec![chrome];
            windows.extend(listed.iter().map(|(_, w)| w.clone()));
            self.listed = listed;
            Ok(windows)
        }

        /// `windows` の一覧の `id` のウィンドウを、これから読む・操作する
        pub fn switch(&mut self, id: usize, blocked: &[String]) -> Result<(), String> {
            let (top, window) = self
                .listed
                .iter()
                .find(|(_, w)| w.id == id)
                .ok_or("その番号のウィンドウはない。list_windows で一覧を読み直して")?;
            if is_blocked(&window.app, blocked) {
                return Err("そのアプリは、使う人が「触らせない」にしている".into());
            }
            let (hwnd, pid) = (top.hwnd, top.pid);
            // 最小化していたら、前に出さずに元の大きさに戻す（最小化したままでは中を読めない）
            if restore(hwnd) {
                std::thread::sleep(std::time::Duration::from_millis(400));
            }
            self.window = self
                .automation
                .element_from_handle(hwnd.into())
                .map_err(|_| "そのウィンドウはもうない（閉じられた？）。list_windows で一覧を読み直して".to_string())?;
            self.pid = pid;
            self.chosen = true;
            self.launcher = false;
            self.last.clear();
            self.shot_frame = None;
            self.take_window();
            Ok(())
        }

        /// 画面に見えている、押せるもの・入れられるものを読む。
        /// 1つも読めなければ、少し待ってもう一度読む（Chrome・Discord などの Chromium のアプリは、
        /// UI Automation で最初に聞かれてから中身を出しはじめる）
        pub fn read(&mut self) -> Result<Vec<Item>, String> {
            let items = self.read_once()?;
            if !items.is_empty() {
                return Ok(items);
            }
            std::thread::sleep(std::time::Duration::from_millis(700));
            self.read_once()
        }

        fn read_once(&mut self) -> Result<Vec<Item>, String> {
            if !self.chosen {
                return Err("まだウィンドウを選んでいない。list_windows で一覧を見て、read_screen の window に番号を入れる".into());
            }
            // タブを開いたあとなどで、ウィンドウが入れ替わっていることがある
            if self.window.get_bounding_rectangle().is_err() {
                self.window = find_window(&self.automation, self.pid, &self.moved())?;
                self.take_window();
            }
            let frame = self.window.get_bounding_rectangle().map_err(err)?;
            // ページの中身の範囲（Chrome では、最初の Document がいまのタブのページ）
            let page = self
                .on_nemu_chrome()
                .then(|| self.page_rect())
                .flatten();
            let found = self.parts()?;
            let mut last = Vec::new();
            for element in found {
                if last.len() >= MAX_ITEMS {
                    break;
                }
                let Ok(rect) = element.get_bounding_rectangle() else {
                    continue;
                };
                if rect.get_width() <= 0 || rect.get_height() <= 0 || !inside(&frame, &rect) {
                    continue;
                }
                let Ok(control) = element.get_control_type() else {
                    continue;
                };
                // Chrome のページ（Document）そのものは、入れられるものとして見せない
                if control == ControlType::Document && self.on_nemu_chrome() {
                    continue;
                }
                let kind = KINDS
                    .iter()
                    .find(|(k, _)| *k == control)
                    .map_or("other", |(_, name)| name);
                let name = clip(element.get_name().unwrap_or_default().trim(), 80);
                let value = (kind == "textbox" || kind == "combobox")
                    .then(|| element.get_pattern::<UIValuePattern>().ok())
                    .flatten()
                    .and_then(|p| p.get_value().ok())
                    .map(|v| clip(&v, 120));
                // 名前も値もないものは、AI が選べないので見せない
                if name.is_empty() && value.as_deref().unwrap_or("").is_empty() && kind != "textbox" {
                    continue;
                }
                let item = Item {
                    id: last.len() + 1,
                    kind,
                    name,
                    value,
                    at: center(&rect),
                    in_page: page.as_ref().is_some_and(|p| inside(p, &rect)),
                };
                last.push((element, item));
            }
            let items = last.iter().map(|(_, item)| item.clone()).collect();
            self.last = last;
            self.read_title = self.title();
            Ok(items)
        }

        /// いまのウィンドウの中の、押せるもの・入れられるもの（`KINDS`）。
        /// 「NEMU.」の仮想デスクトップに移したウィンドウでは、画面の外かを見ず、子のウィンドウ（文字欄など）からも集める
        /// （実機の実験で、移すと子のウィンドウがトップのウィンドウの中身の一覧から抜けた）
        fn parts(&self) -> Result<Vec<UIElement>, String> {
            if !self.away() {
                return self.window.find_all(TreeScope::Descendants, &self.condition).map_err(err);
            }
            let mut found = self.window.find_all(TreeScope::Descendants, &self.any_place).map_err(err)?;
            let mut seen: std::collections::HashSet<Vec<i32>> = found.iter().filter_map(|e| e.get_runtime_id().ok()).collect();
            for child in child_windows(self.hwnd()?) {
                let Ok(element) = self.automation.element_from_handle(child.into()) else { continue };
                let Ok(inside) = element.find_all(TreeScope::Subtree, &self.any_place) else { continue };
                for part in inside {
                    if part.get_runtime_id().is_ok_and(|id| seen.insert(id)) {
                        found.push(part);
                    }
                }
            }
            Ok(found)
        }

        /// 読んだときと同じタブか。ちがえば（使う人がタブを替えたなど）、読んだ場所はもう別のものなので押さない
        fn same_tab(&self) -> Result<String, String> {
            let title = self.title();
            if title != self.read_title {
                return Err(format!("タブが変わった（いまは「{title}」）ので、押さなかった。read_screen で読み直して"));
            }
            Ok(title)
        }

        /// `id` のものが、いまどこにあるか（読んだあとに動いていたら、新しい場所）
        pub fn locate(&self, id: usize) -> Result<Item, String> {
            let (element, item) = self.element(id)?;
            let rect = element
                .get_bounding_rectangle()
                .map_err(|_| "画面が変わって、それはもうない。read_screen で画面を読み直して")?;
            // 「NEMU.」の仮想デスクトップに移したウィンドウは、全部が画面の外ということになるので見ない
            if rect.get_width() <= 0 || (!self.away() && element.is_offscreen().unwrap_or(true)) {
                return Err("それは画面の外にある。read_screen で画面を読み直して".into());
            }
            Ok(Item {
                at: center(&rect),
                ..item.clone()
            })
        }

        /// `id` のものを、本物のマウスを使わずに押す
        pub fn press(&mut self, id: usize) -> Result<Done, String> {
            let item = self.locate(id)?;
            if item.in_page && self.on_nemu_chrome() {
                if let Some((x, y)) = self.css_point(item.at) {
                    let title = self.same_tab()?;
                    if let Some(cdp) = self.cdp.as_mut() {
                        cdp.click(&title, x, y)?;
                        return Ok(Done::Quietly);
                    }
                }
            }
            let (element, _) = self.element(id)?;
            Ok(if invoke(element) { Done::Quietly } else { Done::NeedsMouse })
        }

        /// `at` を本物のマウスで左クリックする。押す前に、その点がいまのウィンドウ（か NEMU.）の上かを確かめる。マウスは元の場所に戻す
        pub fn click_with_mouse(&self, at: Point) -> Result<(), String> {
            self.click_with_mouse_as(at, super::ClickKind::Left)
        }

        /// いまのウィンドウの画像を撮って、JPEG にして返す（長いほうの辺が SHOT_MAX まで）。幅・高さも返す。
        /// ほかのウィンドウの後ろにあっても、そのウィンドウだけを撮る（PrintWindow）。最小化していたら元の大きさに戻す
        pub fn see(&mut self) -> Result<(Vec<u8>, u32, u32), String> {
            if !self.chosen {
                return Err("まだウィンドウを選んでいない。list_windows で一覧を見て、read_screen の window に番号を入れる".into());
            }
            let hwnd = self.hwnd()?;
            if restore(hwnd) {
                std::thread::sleep(std::time::Duration::from_millis(400));
            }
            let (image, left, top) = capture(hwnd)?;
            let (w, h) = image.dimensions();
            let scale = (f64::from(super::SHOT_MAX) / f64::from(w.max(h))).min(1.0);
            let image = if scale < 1.0 {
                let (nw, nh) = ((f64::from(w) * scale).round() as u32, (f64::from(h) * scale).round() as u32);
                image::imageops::resize(&image, nw.max(1), nh.max(1), image::imageops::FilterType::Triangle)
            } else {
                image
            };
            let mut jpeg = Vec::new();
            image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg, 75)
                .encode_image(&image)
                .map_err(err)?;
            self.shot_frame = Some((left, top, scale));
            Ok((jpeg, image.width(), image.height()))
        }

        /// 最後に `see` で撮った画像の座標（x, y）が、画面のどこか
        pub fn shot_point(&self, x: f64, y: f64) -> Result<Point, String> {
            let (left, top, scale) = self.shot_frame.ok_or("先に see でウィンドウの画像を見て、その画像の座標を入れる")?;
            Ok(Point {
                x: left + (x / scale).round() as i32,
                y: top + (y / scale).round() as i32,
            })
        }

        /// 画面の `at` を、本物のマウスを使わずに押す（そのウィンドウにクリックの知らせを直接送る。ほかのウィンドウの後ろにあっても届く）。
        /// 知らせを受け取らないアプリもある
        pub fn click_quietly(&mut self, at: Point, kind: super::ClickKind) -> Result<Done, String> {
            let hwnd = self.hwnd()?;
            self.last.clear();
            // その点にボタンなどの部品があれば、UI Automation のパターンで押す。
            // ストアのアプリ（電卓など）は、クリックの知らせを送っても受け取らないため（実機で確かめた）
            if kind == super::ClickKind::Left && self.press_part_at(at) {
                return Ok(Done::Quietly);
            }
            Ok(if post_click(hwnd, at, kind) { Done::Quietly } else { Done::NeedsMouse })
        }

        /// 画面の `at` にある、いまのウィンドウの中のボタン・リンク・項目などを、パターンで押す。押せたら true。
        /// 画面のいちばん手前ではなく、いまのウィンドウの部品から探すので、ほかのウィンドウに隠れていても押せる
        fn press_part_at(&self, at: Point) -> bool {
            const PRESSABLE: [ControlType; 10] = [
                ControlType::Button,
                ControlType::SplitButton,
                ControlType::Hyperlink,
                ControlType::TabItem,
                ControlType::MenuItem,
                ControlType::ListItem,
                ControlType::TreeItem,
                ControlType::DataItem,
                ControlType::CheckBox,
                ControlType::RadioButton,
            ];
            let Ok(parts) = in_pixels(|| self.parts()) else {
                return false;
            };
            // `at` が入る部品のうち、いちばん小さいもの（一覧の項目の中のボタンなら、ボタンのほう）
            let part = in_pixels(|| {
                parts
                    .into_iter()
                    .filter(|e| e.get_control_type().is_ok_and(|c| PRESSABLE.contains(&c)))
                    .filter_map(|e| {
                        let r = e.get_bounding_rectangle().ok()?;
                        let inside = at.x >= r.get_left() && at.x < r.get_right() && at.y >= r.get_top() && at.y < r.get_bottom();
                        inside.then(|| (i64::from(r.get_width()) * i64::from(r.get_height()), e))
                    })
                    .min_by_key(|(area, _)| *area)
            });
            part.is_some_and(|(_, e)| invoke(&e))
        }

        /// 画面の `at` を本物のマウスで押す（ダブルクリック・右クリックも）。押す前に、その点がいまのウィンドウの上かを確かめる
        pub fn click_with_mouse_as(&self, at: Point, kind: super::ClickKind) -> Result<(), String> {
            self.front()?;
            self.click_on_owner(at, kind, self.pid)
        }

        fn click_on_owner(&self, at: Point, kind: super::ClickKind, pid: u32) -> Result<(), String> {
            in_pixels(|| {
                self.check_owner(at, pid)?;
                let mut input = Enigo::new(&Settings::default()).map_err(err)?;
                let previous = input.location().map_err(err)?;
                let _cursor = HiddenClickCursor::at(at);
                let button = if kind == super::ClickKind::Right { Button::Right } else { Button::Left };
                let clicked = input.move_mouse(at.x, at.y, Coordinate::Abs).and_then(|_| {
                    input.button(button, Direction::Click)?;
                    if kind == super::ClickKind::Double {
                        input.button(button, Direction::Click)?;
                    }
                    Ok(())
                });
                // SendInput は入力をキューに入れる。対象が処理する前に戻すと、押し下げや
                // 押し上げの時点でカーソルが対象の外にあり、クリックが成立しないことがある。
                if clicked.is_ok() {
                    std::thread::sleep(std::time::Duration::from_millis(50));
                }
                let _ = input.move_mouse(previous.0, previous.1, Coordinate::Abs);
                clicked.map_err(err)
            })
        }

        /// いまのウィンドウのフォーカスのあるところに、文字を入れる（画面の一覧に出ない入れるところ用。`click_at` で押したあとに使う）。
        /// `real` が false なら文字の知らせを送り、true なら前に出して本物のキーボードで打つ。`submit` なら最後に Enter
        pub fn type_here(&mut self, text: &str, submit: bool, real: bool) -> Result<Done, String> {
            use super::BaseKey;
            if !self.chosen {
                return Err("まだウィンドウを選んでいない。list_windows で選んでから入れる".into());
            }
            self.last.clear();
            if real {
                self.front()?;
                let mut input = Enigo::new(&Settings::default()).map_err(err)?;
                input.text(text).map_err(err)?;
                if submit {
                    input.key(Key::Return, Direction::Click).map_err(err)?;
                }
                return Ok(Done::Quietly);
            }
            let typed = text.chars().all(|c| post_key(&self.window, BaseKey::Char(c)));
            let entered = !submit || post_key(&self.window, BaseKey::Named(0x0D));
            Ok(if typed && entered { Done::Quietly } else { Done::NeedsMouse })
        }

        /// パターンで押したときに、相手にフォーカスを移す設定か（probe で確かめる用。読めなければ None）
        #[cfg(test)]
        pub fn auto_set_focus(&self) -> Option<bool> {
            use windows::core::Interface;
            use windows::Win32::UI::Accessibility::IUIAutomation2;
            let newer = self.automation.as_ref().cast::<IUIAutomation2>().ok()?;
            unsafe { newer.AutoSetFocus() }.ok().map(|on| on.as_bool())
        }

        /// いまのウィンドウのハンドル
        fn hwnd(&self) -> Result<windows::Win32::Foundation::HWND, String> {
            let handle = self.window.get_native_window_handle().map_err(err)?;
            if handle.is_invalid() {
                return Err("ウィンドウのハンドルがない".into());
            }
            Ok(handle.into())
        }

        /// `id` のもの（入れられるもの）に、本物のキーボードを使わずに文字を入れる（Enter は押さない。押すのは `submit`）。
        /// Chrome のページの中は DevTools Protocol で、ほかは UI Automation（ValuePattern。日本語入力の状態に左右されず、
        /// クリップボードも使わない。決定 007）で入れる
        pub fn type_into(&mut self, id: usize, text: &str) -> Result<Done, String> {
            let item = self.locate(id)?;
            if item.in_page && self.on_nemu_chrome() {
                if let Some((x, y)) = self.css_point(item.at) {
                    let title = self.same_tab()?;
                    if let Some(cdp) = self.cdp.as_mut() {
                        cdp.click(&title, x, y)?;
                        cdp.replace_text(&title, text)?;
                        return Ok(Done::Quietly);
                    }
                }
            }
            let (element, _) = self.element(id)?;
            let Ok(pattern) = element.get_pattern::<UIValuePattern>() else {
                return Ok(Done::NeedsMouse);
            };
            // SetValue は入っている文をまるごと置きかえる。空か、短い1行（検索欄・宛先など）のときだけ使う。
            // メモ帳の本文のような長い文・複数行の文は、消すと戻せないので、カーソルの位置に文字の知らせで足す
            let current = pattern.get_value().unwrap_or_default();
            if replaceable(&current) {
                let set = pattern.set_value(text).and_then(|_| pattern.get_value()).is_ok_and(|v| v == text);
                return Ok(if set { Done::Quietly } else { Done::NeedsMouse });
            }
            Ok(if post_text(&self.automation, element, text) { Done::Added } else { Done::NeedsMouse })
        }

        /// 前面の入力欄へ Unicode のキーイベントを送り、長い文や複数行は追記する。
        pub fn type_with_keyboard(&self, id: usize, text: &str) -> Result<bool, String> {
            self.locate(id)?;
            self.front()?;
            let (element, _) = self.element(id)?;
            element.set_focus().map_err(err)?;
            let replace = element.get_pattern::<UIValuePattern>().ok()
                .and_then(|pattern| pattern.get_value().ok())
                .is_some_and(|current| replaceable(&current));
            let mut input = Enigo::new(&Settings::default()).map_err(err)?;
            if replace {
                input.key(Key::Control, Direction::Press).map_err(err)?;
                let selected = input.key(Key::Unicode('a'), Direction::Click);
                let released = input.key(Key::Control, Direction::Release);
                selected.and(released).map_err(err)?;
            }
            input.text(text).map_err(err)?;
            Ok(!replace)
        }

        /// 入れた文字を送る（Enter）。`id` は文字を入れたもの、`text` は入れた文字。
        /// Chrome のアドレスバーなら、その URL を開くか検索する。ページの中なら Enter を送る。
        /// ほかのアプリでは、そのもののウィンドウに Enter のキーの知らせを送る
        pub fn submit(&mut self, id: usize, text: &str) -> Result<Done, String> {
            let item = self.locate(id)?;
            if self.on_nemu_chrome() {
                let title = self.title();
                if let Some(cdp) = self.cdp.as_mut() {
                    if item.in_page {
                        cdp.enter(&title)?;
                    } else {
                        cdp.open(&title, text)?;
                    }
                    return Ok(Done::Quietly);
                }
            }
            let (element, _) = self.element(id)?;
            Ok(if post_enter(&self.automation, element) { Done::Quietly } else { Done::NeedsMouse })
        }

        /// 本物のキーボードで Enter を押す（いまのウィンドウを前に出して）
        pub fn press_enter_with_keyboard(&self) -> Result<(), String> {
            self.front()?;
            let mut input = Enigo::new(&Settings::default()).map_err(err)?;
            input.key(Key::Return, Direction::Click).map_err(err)
        }

        /// キーを押す（`press_key`）。メディアキー（再生・次の曲・音量）は、どのウィンドウにも向けずに押す。
        /// ほかのキーは、`real` が false なら、いまのウィンドウのフォーカスのあるところにキーの知らせを送る
        /// （Ctrl などとの組み合わせは送れないので `NeedsMouse`）。true なら、ウィンドウを前に出して本物のキーボードで押す
        pub fn press_key(&mut self, spec: &super::KeySpec, real: bool) -> Result<Done, String> {
            use super::BaseKey;
            let input = || Enigo::new(&Settings::default()).map_err(err);
            if let BaseKey::Media(vk) = spec.key {
                // まず、選んでいるアプリ（選んでいなければ、いま再生しているアプリ）に、Windows の再生コントロール（SMTC）で頼む。
                // 対応していないアプリと音量のキーは、本物のメディアキーと同じ知らせを送る（キーボードのキーを押したのと同じ）
                let app = if self.chosen { process_name(self.pid) } else { String::new() };
                if smtc_command(vk, &app).unwrap_or(false) {
                    return Ok(Done::Quietly);
                }
                return send_media_key(vk).map(|_| Done::Quietly);
            }
            if !self.chosen {
                return Err("まだウィンドウを選んでいない。list_windows で選んでから押す".into());
            }
            if !real {
                if spec.has_modifiers() {
                    return Ok(Done::NeedsMouse);
                }
                return Ok(if post_key(&self.window, spec.key) { Done::Quietly } else { Done::NeedsMouse });
            }
            self.front()?;
            let mut input = input()?;
            let mods: Vec<Key> = [(spec.ctrl, Key::Control), (spec.alt, Key::Alt), (spec.shift, Key::Shift)]
                .into_iter()
                .filter_map(|(on, key)| on.then_some(key))
                .collect();
            for m in &mods {
                input.key(*m, Direction::Press).map_err(err)?;
            }
            let key = match spec.key {
                BaseKey::Named(vk) | BaseKey::Media(vk) => Key::Other(u32::from(vk)),
                BaseKey::Char(c) => Key::Unicode(c),
            };
            let pressed = input.key(key, Direction::Click).map_err(err);
            for m in mods.iter().rev() {
                let _ = input.key(*m, Direction::Release);
            }
            pressed.map(|_| Done::Quietly)
        }

        /// 本物のマウスを使わずにスクロールする
        pub fn scroll(&mut self, wheel: Wheel) -> Result<Done, String> {
            let down = matches!(wheel, Wheel::Down);
            if self.on_nemu_chrome() {
                let title = self.title();
                if let Some(cdp) = self.cdp.as_mut() {
                    cdp.scroll(&title, down)?;
                    return Ok(Done::Quietly);
                }
            }
            // スクロールできるものを探して、1画面ぶん動かす
            let scrollable = self
                .automation
                .create_property_condition(UIProperty::IsScrollPatternAvailable, Variant::from(true), None)
                .map_err(err)?;
            let amount = if down { ScrollAmount::LargeIncrement } else { ScrollAmount::LargeDecrement };
            let scrolled = self
                .window
                .find_all(TreeScope::Subtree, &scrollable)
                .unwrap_or_default()
                .into_iter()
                .filter_map(|e| e.get_pattern::<UIScrollPattern>().ok())
                .find(|p| p.is_vertically_scrollable().unwrap_or(false))
                .is_some_and(|p| p.scroll(ScrollAmount::NoAmount, amount).is_ok());
            Ok(if scrolled { Done::Quietly } else { Done::NeedsMouse })
        }

        /// 本物のマウスのホイールで、いまのウィンドウの真ん中をスクロールする。マウスは元の場所に戻す
        pub fn scroll_with_mouse(&self, wheel: Wheel) -> Result<(), String> {
            self.front()?;
            let frame = self.window.get_bounding_rectangle().map_err(err)?;
            let at = center(&frame);
            self.check_point(at)?;
            let mut input = Enigo::new(&Settings::default()).map_err(err)?;
            let previous = input.location().map_err(err)?;
            let amount = match wheel {
                Wheel::Up => -5,
                Wheel::Down => 5,
            };
            let scrolled = input
                .move_mouse(at.x, at.y, Coordinate::Abs)
                .and_then(|_| input.scroll(amount, Axis::Vertical))
                .map_err(err);
            let _ = input.move_mouse(previous.0, previous.1, Coordinate::Abs);
            scrolled
        }

        fn element(&self, id: usize) -> Result<&(UIElement, Item), String> {
            self.last
                .iter()
                .find(|(_, item)| item.id == id)
                .ok_or_else(|| "その番号はない。read_screen で画面を読み直して".to_string())
        }

        /// Chrome のページの範囲（画面の物理ピクセル）
        fn page_rect(&self) -> Option<Rect> {
            self.window
                .find_first(TreeScope::Descendants, &self.document)
                .ok()
                .and_then(|d| d.get_bounding_rectangle().ok())
                .filter(|r| r.get_width() > 0 && r.get_height() > 0)
        }

        /// 画面の物理ピクセルの点を、Chrome のページの CSS ピクセルにする
        fn css_point(&mut self, at: Point) -> Option<(f64, f64)> {
            let page = self.page_rect()?;
            let title = self.title();
            let view = self.cdp.as_mut()?.viewport(&title).ok()?;
            let x = f64::from(at.x - page.get_left()) / view.ratio;
            let y = f64::from(at.y - page.get_top()) / view.ratio;
            (x >= 0.0 && y >= 0.0).then_some((x, y))
        }

        /// いまのウィンドウを前に出す（本物のマウス・キーボードを使うときだけ）
        fn front(&self) -> Result<(), String> {
            use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};
            let mut pid = 0;
            unsafe { GetWindowThreadProcessId(GetForegroundWindow(), Some(&mut pid)) };
            if pid == self.pid && pid != 0 {
                return Ok(());
            }
            self.window
                .set_focus()
                .map_err(|_| "ウィンドウを前に出せなかった".to_string())
        }

        /// その点を受け取るのが、いまのウィンドウか（ほかのウィンドウに隠れていないか）。
        /// NEMU. のウィンドウは画面全体を覆う透明なウィンドウで、押すときはクリックを下に通すので、隠しているに数えない
        fn check_point(&self, at: Point) -> Result<(), String> {
            self.check_owner(at, self.pid)
        }

        fn check_owner(&self, at: Point, expected: u32) -> Result<(), String> {
            let element = self
                .automation
                .element_from_point(uiautomation::types::Point::new(at.x, at.y))
                .map_err(err)?;
            let owner = element.get_process_id().map_err(err)?;
            if owner == expected || owner == std::process::id() {
                Ok(())
            } else {
                Err("押す場所が、ほかのウィンドウに隠れている".into())
            }
        }
    }

    /// ShowCursor は入力キューごとに効くので、クリック先のキューに結びつけている間だけ隠す。
    /// 他のアプリのカーソルテーマは変更せず、マウスを元の場所へ戻してから表示回数も戻す。
    pub(crate) struct HiddenClickCursor {
        thread: u32,
        attached: Option<u32>,
        hidden: u32,
    }

    impl HiddenClickCursor {
        fn at(at: Point) -> Self {
            use windows::Win32::Foundation::POINT;
            use windows::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
            use windows::Win32::UI::WindowsAndMessaging::{
                GetWindowThreadProcessId, PeekMessageW, ShowCursor, WindowFromPoint, MSG, PM_NOREMOVE,
            };
            unsafe {
                let thread = GetCurrentThreadId();
                let hwnd = WindowFromPoint(POINT { x: at.x, y: at.y });
                let target = GetWindowThreadProcessId(hwnd, None);
                let mut guard = Self { thread, attached: None, hidden: 0 };
                if target == 0 {
                    return guard;
                }
                if thread != target {
                    // このワーカースレッドにも入力キューを作る。
                    let _ = PeekMessageW(&mut MSG::default(), None, 0, 0, PM_NOREMOVE);
                    if !AttachThreadInput(thread, target, true).as_bool() {
                        return guard;
                    }
                    guard.attached = Some(target);
                }
                for _ in 0..16 {
                    guard.hidden += 1;
                    if ShowCursor(false) < 0 {
                        break;
                    }
                }
                guard
            }
        }
    }

    impl Drop for HiddenClickCursor {
        fn drop(&mut self) {
            use windows::Win32::System::Threading::AttachThreadInput;
            use windows::Win32::UI::WindowsAndMessaging::ShowCursor;
            unsafe {
                for _ in 0..self.hidden {
                    ShowCursor(true);
                }
                if let Some(target) = self.attached {
                    let _ = AttachThreadInput(self.thread, target, false);
                }
            }
        }
    }

    pub(crate) fn hide_current_cursor() -> Option<HiddenClickCursor> {
        use windows::Win32::Foundation::POINT;
        use windows::Win32::UI::WindowsAndMessaging::GetCursorPos;
        in_pixels(|| {
            let mut at = POINT::default();
            unsafe { GetCursorPos(&mut at) }.ok()?;
            Some(HiddenClickCursor::at(Point { x: at.x, y: at.y }))
        })
    }

    /// 全画面のアプリ（ゲーム・動画・スライドの発表など）が前にいるか。いれば NEMU. は見えていない
    pub fn fullscreen_app_running() -> bool {
        use windows::Win32::UI::Shell::{
            SHQueryUserNotificationState, QUNS_BUSY, QUNS_PRESENTATION_MODE, QUNS_RUNNING_D3D_FULL_SCREEN,
        };
        unsafe { SHQueryUserNotificationState() }
            .is_ok_and(|state| [QUNS_BUSY, QUNS_RUNNING_D3D_FULL_SCREEN, QUNS_PRESENTATION_MODE].contains(&state))
    }

    /// UI Automation のクライアントを作る。パターンで押したときに相手にフォーカスを移さない設定にする
    /// （はじめは移す設定で、裏で押した電卓・エクスプローラーが前に出てきた。実機）。
    /// その設定（AutoSetFocus）は Windows 8 からのクライアント（CUIAutomation8）にしかないので、そちらで作る
    fn client() -> Result<UIAutomation, String> {
        use windows::core::Interface;
        use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_ALL};
        use windows::Win32::UI::Accessibility::{CUIAutomation8, IUIAutomation, IUIAutomation2};
        // COM の初期化は呼ぶ側（`Screen::new` の `Com`）でする
        let Ok(automation) = (unsafe { CoCreateInstance::<_, IUIAutomation>(&CUIAutomation8, None, CLSCTX_ALL) }) else {
            return UIAutomation::new_direct().map_err(err);
        };
        match automation.cast::<IUIAutomation2>().map(|newer| unsafe { newer.SetAutoSetFocus(false) }) {
            Ok(Ok(())) => {}
            // 設定できなくても操作はできる。裏で押したアプリが前に出ることがある
            Ok(Err(e)) | Err(e) => eprintln!("UI Automation の AutoSetFocus を切れなかった（裏で押すと前に出ることがある）: {e}"),
        }
        Ok(UIAutomation::from(automation))
    }

    /// 本物のマウスを使わずに押す。押せたら true。
    /// ボタン・リンクは Invoke、チェックは Toggle、一覧の項目は Select、開くものは Expand、どれもなければ既定の操作
    fn invoke(element: &UIElement) -> bool {
        if let Ok(p) = element.get_pattern::<UIInvokePattern>() {
            if p.invoke().is_ok() {
                return true;
            }
        }
        if let Ok(p) = element.get_pattern::<UITogglePattern>() {
            if p.toggle().is_ok() {
                return true;
            }
        }
        if let Ok(p) = element.get_pattern::<UISelectionItemPattern>() {
            if p.select().is_ok() {
                return true;
            }
        }
        if let Ok(p) = element.get_pattern::<UIExpandCollapsePattern>() {
            if p.expand().is_ok() {
                return true;
            }
        }
        element
            .get_pattern::<UILegacyIAccessiblePattern>()
            .is_ok_and(|p| p.do_default_action().is_ok())
    }

    /// そのもの（なければ、いちばん近い親）のウィンドウに、Enter のキーの知らせを送る。送れたら true
    fn post_enter(automation: &UIAutomation, element: &UIElement) -> bool {
        use windows::Win32::Foundation::{HWND, LPARAM, WPARAM};
        use windows::Win32::UI::WindowsAndMessaging::{PostMessageW, WM_CHAR, WM_KEYDOWN, WM_KEYUP};
        const VK_RETURN: usize = 0x0D;
        let Ok(walker) = automation.get_control_view_walker() else { return false };
        let mut current = element.clone();
        for _ in 0..10 {
            if let Ok(handle) = current.get_native_window_handle() {
                if !handle.is_invalid() {
                    let hwnd: HWND = handle.into();
                    // lParam：繰り返し 1 回、スキャンコード 0x1C（Enter）
                    let down = LPARAM(0x001C_0001);
                    let up = LPARAM(0xC01C_0001_u32 as isize);
                    return unsafe {
                        PostMessageW(Some(hwnd), WM_KEYDOWN, WPARAM(VK_RETURN), down).is_ok()
                            && PostMessageW(Some(hwnd), WM_CHAR, WPARAM(VK_RETURN), down).is_ok()
                            && PostMessageW(Some(hwnd), WM_KEYUP, WPARAM(VK_RETURN), up).is_ok()
                    };
                }
            }
            match walker.get_parent(&current) {
                Ok(parent) => current = parent,
                Err(_) => return false,
            }
        }
        false
    }

    /// スタートメニューのアプリ一覧（PowerShell の Get-StartApps。ストアのアプリもふくむ）から、`name` に近いアプリの名前と ID
    fn start_app(name: &str) -> Option<(String, String)> {
        #[derive(serde::Deserialize)]
        struct App {
            #[serde(rename = "Name")]
            name: String,
            #[serde(rename = "AppID")]
            id: String,
        }
        let script = "[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-StartApps | Select-Object Name, AppID | ConvertTo-Json -Compress";
        let out = crate::chrome::hidden(std::process::Command::new("powershell"))
            .args(["-NoProfile", "-NonInteractive", "-Command", script])
            .output()
            .ok()?;
        let text = String::from_utf8_lossy(&out.stdout);
        let apps: Vec<App> = serde_json::from_str(text.trim()).ok()?;
        let names: Vec<String> = apps.iter().map(|a| a.name.clone()).collect();
        let i = super::best_name(&names, name)?;
        Some((apps[i].name.clone(), apps[i].id.clone()))
    }

    /// ファイル（ショートカット）やアプリを、エクスプローラーでダブルクリックしたときと同じように開く。開けたら true。
    /// 使う人の作業のじゃまをしないよう、なるべくフォーカスを取らずに出す（アプリによっては前に出る）
    fn shell_open(target: &std::ffi::OsStr) -> bool {
        shell_open_with(target, std::ffi::OsStr::new(""))
    }

    /// `shell_open` に、渡すもの（コマンドの引数）をつけて開く
    fn shell_open_with(target: &std::ffi::OsStr, params: &std::ffi::OsStr) -> bool {
        use std::os::windows::ffi::OsStrExt;
        use windows::core::{w, PCWSTR};
        use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE};
        use windows::Win32::UI::Shell::ShellExecuteW;
        use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNOACTIVATE;
        let wide: Vec<u16> = target.encode_wide().chain(Some(0)).collect();
        let params: Vec<u16> = params.encode_wide().chain(Some(0)).collect();
        // ShellExecute は STA のスレッドで呼ぶ決まり。UI Automation のスレッド（MTA）で呼ぶと、実機で 20 秒ほど止まった
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let com = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) };
            let args = if params.len() > 1 { PCWSTR(params.as_ptr()) } else { PCWSTR::null() };
            let done = unsafe { ShellExecuteW(None, w!("open"), PCWSTR(wide.as_ptr()), args, None, SW_SHOWNOACTIVATE) };
            // 32 より大きければ開けた（ShellExecute の決まり）
            let _ = tx.send(done.0 as isize > 32);
            if com.is_ok() {
                unsafe { CoUninitialize() };
            }
        });
        // 返事が遅いときは、開いたものとしてウィンドウを探しはじめる
        rx.recv_timeout(std::time::Duration::from_secs(5)).unwrap_or(true)
    }

    /// ウィンドウのフォーカスのあるところ（なければウィンドウ）に、キーの知らせを送る。送れたら true
    fn post_key(window: &UIElement, key: super::BaseKey) -> bool {
        use windows::Win32::Foundation::{HWND, LPARAM, WPARAM};
        use windows::Win32::UI::WindowsAndMessaging::{
            GetGUIThreadInfo, GetWindowThreadProcessId, PostMessageW, GUITHREADINFO, WM_CHAR, WM_KEYDOWN, WM_KEYUP,
        };
        let Ok(handle) = window.get_native_window_handle() else { return false };
        if handle.is_invalid() {
            return false;
        }
        let top: HWND = handle.into();
        let target = unsafe {
            let thread = GetWindowThreadProcessId(top, None);
            let mut info = GUITHREADINFO { cbSize: std::mem::size_of::<GUITHREADINFO>() as u32, ..Default::default() };
            if GetGUIThreadInfo(thread, &mut info).is_ok() && !info.hwndFocus.is_invalid() {
                info.hwndFocus
            } else {
                top
            }
        };
        let down = LPARAM(1);
        let up = LPARAM(0xC000_0001_u32 as isize);
        unsafe {
            match key {
                super::BaseKey::Char(c) => {
                    let mut buf = [0u16; 2];
                    c.encode_utf16(&mut buf)
                        .iter()
                        .all(|unit| PostMessageW(Some(target), WM_CHAR, WPARAM(usize::from(*unit)), down).is_ok())
                }
                super::BaseKey::Named(vk) | super::BaseKey::Media(vk) => {
                    let vk = usize::from(vk);
                    // Enter・Tab・Space・BackSpace・Esc は、文字の知らせもいっしょに送る（それで動くアプリが多い）
                    let char = matches!(vk, 0x0D | 0x09 | 0x20 | 0x08 | 0x1B);
                    PostMessageW(Some(target), WM_KEYDOWN, WPARAM(vk), down).is_ok()
                        && (!char || PostMessageW(Some(target), WM_CHAR, WPARAM(vk), down).is_ok())
                        && PostMessageW(Some(target), WM_KEYUP, WPARAM(vk), up).is_ok()
                }
            }
        }
    }

    /// SetValue で置きかえてよい中身か（空か、改行のない短い文）
    fn replaceable(current: &str) -> bool {
        current.is_empty() || (!current.contains(['\n', '\r']) && current.chars().count() <= 100)
    }

    /// そのもの（なければ、いちばん近い親）のウィンドウに、文字の知らせ（WM_CHAR）を1文字ずつ送る。
    /// カーソルの位置に入る。送れたら true
    fn post_text(automation: &UIAutomation, element: &UIElement, text: &str) -> bool {
        use windows::Win32::Foundation::{LPARAM, WPARAM};
        use windows::Win32::UI::WindowsAndMessaging::{PostMessageW, WM_CHAR};
        let Some(hwnd) = nearest_hwnd(automation, element) else { return false };
        let mut buf = [0u16; 2];
        text.replace("\r\n", "\r").replace('\n', "\r").chars().all(|c| {
            c.encode_utf16(&mut buf)
                .iter()
                .all(|unit| unsafe { PostMessageW(Some(hwnd), WM_CHAR, WPARAM(usize::from(*unit)), LPARAM(1)).is_ok() })
        })
    }

    /// そのものか、いちばん近い親の、ウィンドウのハンドル
    fn nearest_hwnd(automation: &UIAutomation, element: &UIElement) -> Option<windows::Win32::Foundation::HWND> {
        let walker = automation.get_control_view_walker().ok()?;
        let mut current = element.clone();
        for _ in 0..10 {
            if let Ok(handle) = current.get_native_window_handle() {
                if !handle.is_invalid() {
                    return Some(handle.into());
                }
            }
            current = walker.get_parent(&current).ok()?;
        }
        None
    }

    /// `top` の中の子のウィンドウ（孫もふくむ。見えているものだけ）
    fn child_windows(top: windows::Win32::Foundation::HWND) -> Vec<windows::Win32::Foundation::HWND> {
        use windows::core::BOOL;
        use windows::Win32::Foundation::{HWND, LPARAM};
        use windows::Win32::UI::WindowsAndMessaging::{EnumChildWindows, IsWindowVisible};
        unsafe extern "system" fn collect(hwnd: HWND, all: LPARAM) -> BOOL {
            // SAFETY: `all` は下の `EnumChildWindows` に渡した `Vec<HWND>` を指す
            unsafe { (*(all.0 as *mut Vec<HWND>)).push(hwnd) };
            true.into()
        }
        let mut all: Vec<HWND> = Vec::new();
        unsafe {
            let _ = EnumChildWindows(Some(top), Some(collect), LPARAM(&mut all as *mut Vec<HWND> as isize));
        }
        all.retain(|&h| unsafe { IsWindowVisible(h) }.as_bool());
        all.truncate(200);
        all
    }

    /// いちばん上のウィンドウ
    pub(super) struct TopWindow {
        pub hwnd: windows::Win32::Foundation::HWND,
        pub pid: u32,
        pub title: String,
        pub minimized: bool,
    }

    /// デスクトップに出ている（最小化をふくむ）タイトルのある、いちばん上のウィンドウ。前にあるものから順に。
    /// 見えないもの・隠れている（cloaked。ほかの仮想デスクトップ、止まっているストアのアプリ）もの・ツールのウィンドウは入れない
    /// ただし `moved`（「NEMU.」の仮想デスクトップに移したウィンドウ）は、隠れていても入れる
    pub(super) fn top_windows_with(moved: &[isize]) -> Vec<TopWindow> {
        use windows::core::BOOL;
        use windows::Win32::Foundation::{HWND, LPARAM, RECT};
        use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED};
        use windows::Win32::UI::WindowsAndMessaging::{
            EnumWindows, GetWindowLongW, GetWindowRect, GetWindowTextW, GetWindowThreadProcessId, IsIconic, IsWindowVisible,
            GWL_EXSTYLE, WS_EX_TOOLWINDOW,
        };
        unsafe extern "system" fn collect(hwnd: HWND, all: LPARAM) -> BOOL {
            // SAFETY: `all` は下の `EnumWindows` に渡した `Vec<HWND>` を指す
            unsafe { (*(all.0 as *mut Vec<HWND>)).push(hwnd) };
            true.into()
        }
        let mut all: Vec<HWND> = Vec::new();
        unsafe {
            let _ = EnumWindows(Some(collect), LPARAM(&mut all as *mut Vec<HWND> as isize));
        }
        all.into_iter()
            .filter_map(|hwnd| unsafe {
                if !IsWindowVisible(hwnd).as_bool() || GetWindowLongW(hwnd, GWL_EXSTYLE) as u32 & WS_EX_TOOLWINDOW.0 != 0 {
                    return None;
                }
                let mut cloaked = 0u32;
                let read = DwmGetWindowAttribute(
                    hwnd,
                    DWMWA_CLOAKED,
                    &mut cloaked as *mut u32 as *mut std::ffi::c_void,
                    std::mem::size_of::<u32>() as u32,
                );
                if read.is_ok() && cloaked != 0 && !moved.contains(&(hwnd.0 as isize)) {
                    return None;
                }
                let minimized = IsIconic(hwnd).as_bool();
                let mut rect = RECT::default();
                let sized = GetWindowRect(hwnd, &mut rect).is_ok() && rect.right > rect.left && rect.bottom > rect.top;
                if !minimized && !sized {
                    return None;
                }
                let mut buffer = [0u16; 512];
                let length = GetWindowTextW(hwnd, &mut buffer);
                let title = String::from_utf16_lossy(&buffer[..length.max(0) as usize]).trim().to_string();
                if title.is_empty() {
                    return None;
                }
                let mut pid = 0u32;
                GetWindowThreadProcessId(hwnd, Some(&mut pid));
                Some(TopWindow { hwnd, pid, title, minimized })
            })
            .collect()
    }

    /// `f` のあいだだけ、このスレッドの座標を画面の本当の画素にする（Per-Monitor V2）。
    /// 拡大率が 125% などのとき、そうしないとウィンドウの大きさが小さく返り、撮った画像の右と下が切れる
    fn in_pixels<T>(f: impl FnOnce() -> T) -> T {
        use windows::Win32::UI::HiDpi::{SetThreadDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2};
        let before = unsafe { SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) };
        let result = f();
        if !before.is_invalid() {
            unsafe { SetThreadDpiAwarenessContext(before) };
        }
        result
    }

    /// ウィンドウだけを撮る（ほかのウィンドウの後ろにあっても）。画像と、画面での左上を返す（画面の本当の画素で）
    fn capture(hwnd: windows::Win32::Foundation::HWND) -> Result<(image::RgbImage, i32, i32), String> {
        in_pixels(|| capture_in_pixels(hwnd))
    }

    fn capture_in_pixels(hwnd: windows::Win32::Foundation::HWND) -> Result<(image::RgbImage, i32, i32), String> {
        use windows::Win32::Foundation::RECT;
        use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_EXTENDED_FRAME_BOUNDS};
        use windows::Win32::Graphics::Gdi::{
            CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC, GetDIBits, ReleaseDC, SelectObject,
            BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS,
        };
        use windows::Win32::Storage::Xps::{PrintWindow, PRINT_WINDOW_FLAGS};
        use windows::Win32::UI::WindowsAndMessaging::GetWindowRect;
        // ウィンドウの中身を、Chrome・ストアのアプリのように GPU で描くものも撮る
        const PW_RENDERFULLCONTENT: u32 = 2;
        let mut rect = RECT::default();
        unsafe { GetWindowRect(hwnd, &mut rect) }.map_err(err)?;
        let (w, h) = (rect.right - rect.left, rect.bottom - rect.top);
        if w <= 0 || h <= 0 {
            return Err("ウィンドウの大きさが 0（最小化している？）".into());
        }
        // 大きすぎるウィンドウ（ふつうの画面の何倍も）は撮らない。メモリを取りすぎないように
        const MAX_SIDE: i32 = 16_384;
        if w > MAX_SIDE || h > MAX_SIDE {
            return Err(format!("ウィンドウが大きすぎて撮れない（{w}×{h}）"));
        }
        let size = (w as usize).checked_mul(h as usize).and_then(|n| n.checked_mul(4)).ok_or("ウィンドウが大きすぎて撮れない")?;
        let mut bgra = vec![0u8; size];
        let printed = unsafe {
            // 作ったものは、途中で失敗しても全部片づける（Drop）
            struct Gdi {
                screen: windows::Win32::Graphics::Gdi::HDC,
                dc: windows::Win32::Graphics::Gdi::HDC,
                bitmap: windows::Win32::Graphics::Gdi::HBITMAP,
            }
            impl Drop for Gdi {
                fn drop(&mut self) {
                    unsafe {
                        if !self.bitmap.is_invalid() {
                            let _ = DeleteObject(self.bitmap.into());
                        }
                        if !self.dc.is_invalid() {
                            let _ = DeleteDC(self.dc);
                        }
                        if !self.screen.is_invalid() {
                            ReleaseDC(None, self.screen);
                        }
                    }
                }
            }
            let mut gdi = Gdi { screen: GetDC(None), dc: Default::default(), bitmap: Default::default() };
            if gdi.screen.is_invalid() {
                return Err("画面を撮る準備ができなかった（GetDC）".into());
            }
            gdi.dc = CreateCompatibleDC(Some(gdi.screen));
            if gdi.dc.is_invalid() {
                return Err("画面を撮る準備ができなかった（CreateCompatibleDC）".into());
            }
            gdi.bitmap = CreateCompatibleBitmap(gdi.screen, w, h);
            if gdi.bitmap.is_invalid() {
                return Err("画面を撮る準備ができなかった（CreateCompatibleBitmap）".into());
            }
            let (dc, bitmap) = (gdi.dc, gdi.bitmap);
            let old = SelectObject(dc, bitmap.into());
            let printed = PrintWindow(hwnd, dc, PRINT_WINDOW_FLAGS(PW_RENDERFULLCONTENT)).as_bool();
            let mut info = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: w,
                    // マイナスで、上の行から並べる
                    biHeight: -h,
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB.0,
                    ..Default::default()
                },
                ..Default::default()
            };
            SelectObject(dc, old);
            let lines = GetDIBits(dc, bitmap, 0, h as u32, Some(bgra.as_mut_ptr().cast()), &mut info, DIB_RGB_COLORS);
            drop(gdi);
            printed && lines == h
        };
        if !printed {
            return Err("ウィンドウの画像を撮れなかった".into());
        }
        let rgb: Vec<u8> = bgra.as_chunks::<4>().0.iter().flat_map(|p| [p[2], p[1], p[0]]).collect();
        let image = image::RgbImage::from_raw(w as u32, h as u32, rgb).ok_or("画像を作れなかった")?;
        // ウィンドウのまわりの見えない縁（大きさを変えるつまみ。撮ると黒い帯になる）を切り落とす
        let mut frame = RECT::default();
        let framed = unsafe {
            DwmGetWindowAttribute(
                hwnd,
                DWMWA_EXTENDED_FRAME_BOUNDS,
                (&mut frame as *mut RECT).cast(),
                std::mem::size_of::<RECT>() as u32,
            )
        }
        .is_ok();
        let Some((x, y, fw, fh)) = framed.then(|| visible_part(&rect, &frame)).flatten() else {
            return Ok((image, rect.left, rect.top));
        };
        let image = image::imageops::crop_imm(&image, x, y, fw, fh).to_image();
        Ok((image, rect.left + x as i32, rect.top + y as i32))
    }

    /// `frame` が `outer` の中のどこか（`outer` の左上からの x, y と幅・高さ）。はみ出す・空なら None
    fn visible_part(outer: &windows::Win32::Foundation::RECT, frame: &windows::Win32::Foundation::RECT) -> Option<(u32, u32, u32, u32)> {
        let left = frame.left.max(outer.left);
        let top = frame.top.max(outer.top);
        let right = frame.right.min(outer.right);
        let bottom = frame.bottom.min(outer.bottom);
        (right > left && bottom > top).then(|| {
            ((left - outer.left) as u32, (top - outer.top) as u32, (right - left) as u32, (bottom - top) as u32)
        })
    }

    /// 画面の `at` にある、`top` の中のいちばん奥の子ウィンドウに、クリックの知らせを送る。送れたら true
    fn post_click(top: windows::Win32::Foundation::HWND, at: Point, kind: super::ClickKind) -> bool {
        in_pixels(|| post_click_in_pixels(top, at, kind))
    }

    fn post_click_in_pixels(top: windows::Win32::Foundation::HWND, at: Point, kind: super::ClickKind) -> bool {
        use windows::Win32::Foundation::{HWND, LPARAM, POINT, WPARAM};
        use windows::Win32::Graphics::Gdi::ScreenToClient;
        use windows::Win32::UI::WindowsAndMessaging::{
            ChildWindowFromPointEx, PostMessageW, CWP_SKIPDISABLED, CWP_SKIPINVISIBLE, CWP_SKIPTRANSPARENT, WM_LBUTTONDBLCLK,
            WM_LBUTTONDOWN, WM_LBUTTONUP, WM_MOUSEMOVE, WM_RBUTTONDOWN, WM_RBUTTONUP,
        };
        const MK_LBUTTON: usize = 0x1;
        const MK_RBUTTON: usize = 0x2;
        let client = |hwnd: HWND| {
            let mut p = POINT { x: at.x, y: at.y };
            let _ = unsafe { ScreenToClient(hwnd, &mut p) };
            p
        };
        let mut target = top;
        for _ in 0..20 {
            let child = unsafe {
                ChildWindowFromPointEx(target, client(target), CWP_SKIPINVISIBLE | CWP_SKIPDISABLED | CWP_SKIPTRANSPARENT)
            };
            if child.is_invalid() || child == target {
                break;
            }
            target = child;
        }
        let p = client(target);
        let spot = LPARAM((((p.y as u16) as isize) << 16) | (p.x as u16) as isize);
        let post = |message, keys: usize| unsafe { PostMessageW(Some(target), message, WPARAM(keys), spot).is_ok() };
        match kind {
            super::ClickKind::Left => {
                post(WM_MOUSEMOVE, 0) && post(WM_LBUTTONDOWN, MK_LBUTTON) && post(WM_LBUTTONUP, 0)
            }
            super::ClickKind::Double => {
                post(WM_MOUSEMOVE, 0)
                    && post(WM_LBUTTONDOWN, MK_LBUTTON)
                    && post(WM_LBUTTONUP, 0)
                    && post(WM_LBUTTONDBLCLK, MK_LBUTTON)
                    && post(WM_LBUTTONUP, 0)
            }
            super::ClickKind::Right => {
                post(WM_MOUSEMOVE, 0) && post(WM_RBUTTONDOWN, MK_RBUTTON) && post(WM_RBUTTONUP, 0)
            }
        }
    }

    /// 最小化したウィンドウを、前に出さずに（フォーカスを取らずに）元の大きさに戻す。戻したら true
    fn restore(hwnd: windows::Win32::Foundation::HWND) -> bool {
        use windows::Win32::UI::WindowsAndMessaging::{IsIconic, ShowWindow, SW_SHOWNOACTIVATE};
        unsafe {
            if !IsIconic(hwnd).as_bool() {
                return false;
            }
            let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        }
        true
    }

    /// Windows の再生コントロール（SMTC。音楽・動画のアプリが Windows に「いま再生中」を知らせるしくみ）で、
    /// 再生・一時停止・次・前・停止を頼む。`app`（実行ファイルの名前）が空なら、いま再生しているアプリに頼む。
    /// そのアプリが SMTC に出ていない・音量のキーなら false
    pub(super) fn smtc_command(vk: u16, app: &str) -> windows::core::Result<bool> {
        use windows::Media::Control::GlobalSystemMediaTransportControlsSessionManager as Manager;
        if !matches!(vk, 0xB0..=0xB3) {
            return Ok(false);
        }
        let manager = Manager::RequestAsync()?.join()?;
        let session = if app.is_empty() {
            manager.GetCurrentSession().ok()
        } else {
            let stem = app.to_lowercase().trim_end_matches(".exe").to_string();
            let sessions = manager.GetSessions()?;
            (0..sessions.Size()?).filter_map(|i| sessions.GetAt(i).ok()).find(|s| {
                s.SourceAppUserModelId()
                    .is_ok_and(|id| id.to_string().to_lowercase().contains(&stem))
            })
        };
        let Some(session) = session else { return Ok(false) };
        let asked = match vk {
            0xB3 => session.TryTogglePlayPauseAsync()?,
            0xB0 => session.TrySkipNextAsync()?,
            0xB1 => session.TrySkipPreviousAsync()?,
            _ => session.TryStopAsync()?,
        };
        asked.join()
    }

    /// 本物のメディアキーと同じ知らせを送る（拡張キーの印をつける。印がないと受け取らないアプリがある）
    pub(super) fn send_media_key(vk: u16) -> Result<(), String> {
        use windows::Win32::UI::Input::KeyboardAndMouse::{
            MapVirtualKeyW, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYBD_EVENT_FLAGS,
            KEYEVENTF_EXTENDEDKEY, KEYEVENTF_KEYUP, MAPVK_VK_TO_VSC, VIRTUAL_KEY,
        };
        let scan = unsafe { MapVirtualKeyW(u32::from(vk), MAPVK_VK_TO_VSC) } as u16;
        let key = |flags: KEYBD_EVENT_FLAGS| INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT { wVk: VIRTUAL_KEY(vk), wScan: scan, dwFlags: flags, time: 0, dwExtraInfo: 0 },
            },
        };
        let inputs = [key(KEYEVENTF_EXTENDEDKEY), key(KEYEVENTF_EXTENDEDKEY | KEYEVENTF_KEYUP)];
        let sent = unsafe { SendInput(&inputs, std::mem::size_of::<INPUT>() as i32) };
        if sent == 2 {
            Ok(())
        } else {
            Err("メディアキーを送れなかった".into())
        }
    }

    /// そのプロセスの音の大きさ（0〜1）の、`samples` 回（0.1 秒ごと）測ったうちのいちばん大きい値。
    /// 音のセッションがなければ（音を出すアプリでなければ）None。いまの出力先のスピーカー・ヘッドホンで測る
    pub(super) fn loudness(pid: u32, samples: usize) -> Option<f32> {
        use windows::core::Interface;
        use windows::Win32::Media::Audio::Endpoints::IAudioMeterInformation;
        use windows::Win32::Media::Audio::{
            eMultimedia, eRender, IAudioSessionControl2, IAudioSessionManager2, IMMDeviceEnumerator, MMDeviceEnumerator,
        };
        use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_ALL};
        let meters: Vec<IAudioMeterInformation> = unsafe {
            let devices: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).ok()?;
            let device = devices.GetDefaultAudioEndpoint(eRender, eMultimedia).ok()?;
            let manager: IAudioSessionManager2 = device.Activate(CLSCTX_ALL, None).ok()?;
            let sessions = manager.GetSessionEnumerator().ok()?;
            (0..sessions.GetCount().ok()?)
                .filter_map(|i| sessions.GetSession(i).ok())
                .filter(|c| c.cast::<IAudioSessionControl2>().is_ok_and(|c2| c2.GetProcessId().ok() == Some(pid)))
                .filter_map(|c| c.cast::<IAudioMeterInformation>().ok())
                .collect()
        };
        if meters.is_empty() {
            return None;
        }
        let mut loudest = 0.0f32;
        for i in 0..samples {
            for m in &meters {
                loudest = loudest.max(unsafe { m.GetPeakValue() }.unwrap_or(0.0));
            }
            if i + 1 < samples {
                std::thread::sleep(std::time::Duration::from_millis(100));
            }
        }
        Some(loudest)
    }

    /// プロセスの実行ファイルの名前（chrome.exe など）。読めなければ空
    pub(super) fn process_name(pid: u32) -> String {
        process_path(pid).rsplit(['\\', '/']).next().unwrap_or("").to_string()
    }

    /// プロセスの実行ファイルの場所。読めなければ空
    fn process_path(pid: u32) -> String {
        use windows::core::PWSTR;
        use windows::Win32::Foundation::CloseHandle;
        use windows::Win32::System::Threading::{
            OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
        };
        unsafe {
            let Ok(handle) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
                return String::new();
            };
            let mut buffer = [0u16; 1024];
            let mut size = buffer.len() as u32;
            let read = QueryFullProcessImageNameW(handle, PROCESS_NAME_WIN32, PWSTR(buffer.as_mut_ptr()), &mut size);
            let _ = CloseHandle(handle);
            if read.is_err() {
                return String::new();
            }
            String::from_utf16_lossy(&buffer[..size as usize])
        }
    }


    /// `pid` の、見えているいちばん大きいウィンドウ。`moved`（「NEMU.」の仮想デスクトップに移したウィンドウ）は、見えていなくてもよい
    fn find_window(automation: &UIAutomation, pid: u32, moved: &[isize]) -> Result<UIElement, String> {
        let root = automation.get_root_element().map_err(err)?;
        let mine = automation
            .create_property_condition(UIProperty::ProcessId, Variant::from(pid as i32), None)
            .map_err(err)?;
        root.find_all(TreeScope::Children, &mine)
            .map_err(err)?
            .into_iter()
            .filter_map(|w| {
                let rect = w.get_bounding_rectangle().ok()?;
                let area = i64::from(rect.get_width()) * i64::from(rect.get_height());
                let away = w.get_native_window_handle().is_ok_and(|h| moved.contains(&(windows::Win32::Foundation::HWND::from(h).0 as isize)));
                (area > 0 && (away || !w.is_offscreen().unwrap_or(true))).then_some((area, w))
            })
            .max_by_key(|(area, _)| *area)
            .map(|(_, w)| w)
            .ok_or_else(|| "ウィンドウが見つからない（閉じられた？）".to_string())
    }

    fn inside(frame: &Rect, rect: &Rect) -> bool {
        let c = center(rect);
        c.x >= frame.get_left() && c.x < frame.get_right() && c.y >= frame.get_top() && c.y < frame.get_bottom()
    }

    fn center(rect: &Rect) -> Point {
        Point {
            x: rect.get_left() + rect.get_width() / 2,
            y: rect.get_top() + rect.get_height() / 2,
        }
    }

    fn clip(text: &str, max: usize) -> String {
        let mut out: String = text.chars().take(max).collect();
        if text.chars().count() > max {
            out.push('…');
        }
        out
    }

    fn err(e: impl std::fmt::Display) -> String {
        e.to_string()
    }
}

#[cfg(not(windows))]
pub(crate) fn hide_current_cursor() -> Option<()> {
    None
}

/// Windows のほかでは、ビルドできるようにするだけ（NEMU.の手のパーツは動かない）
#[cfg(not(windows))]
mod stub {
    use super::{Done, Item, Point, Wheel, Window};
    use crate::cdp::Cdp;

    const ONLY_WINDOWS: &str = "画面を読む・操作するのは Windows だけ";

    pub fn fullscreen_app_running() -> bool {
        false
    }

    pub struct Screen;

    impl Screen {
        pub fn new() -> Result<Self, String> {
            Err(ONLY_WINDOWS.into())
        }
        pub fn set_chrome(&mut self, _pid: u32) {}
        pub fn go_away(&mut self, _on: bool) {}
        pub fn hand_over(&mut self) {}
        pub fn has_chrome(&self) -> bool {
            false
        }
        pub fn use_chrome(&mut self) -> Result<(), String> {
            Err(ONLY_WINDOWS.into())
        }
        pub fn start_button(&self, _blocked: &[String]) -> Result<Point, String> {
            Err(ONLY_WINDOWS.into())
        }
        pub fn click_start(&mut self, _at: Point, _blocked: &[String]) -> Result<(), String> {
            Err(ONLY_WINDOWS.into())
        }
        pub fn launcher_active(&self) -> bool {
            false
        }
        pub fn refresh_start_search(&mut self, _blocked: &[String]) -> Result<bool, String> {
            Err(ONLY_WINDOWS.into())
        }
        pub fn open_app(&mut self, _name: &str, _blocked: &[String]) -> Result<String, String> {
            Err(ONLY_WINDOWS.into())
        }
        pub fn open_files(
            &mut self,
            _files: &[std::path::PathBuf],
            _app: Option<&str>,
            _blocked: &[String],
        ) -> Result<String, String> {
            Err(ONLY_WINDOWS.into())
        }
        pub fn sound(&self) -> Option<bool> {
            None
        }
        pub fn see(&mut self) -> Result<(Vec<u8>, u32, u32), String> {
            Err(ONLY_WINDOWS.into())
        }
        pub fn shot_point(&self, _x: f64, _y: f64) -> Result<Point, String> {
            Err(ONLY_WINDOWS.into())
        }
        pub fn click_quietly(&mut self, _at: Point, _kind: super::ClickKind) -> Result<Done, String> {
            Err(ONLY_WINDOWS.into())
        }
        pub fn click_with_mouse_as(&self, _at: Point, _kind: super::ClickKind) -> Result<(), String> {
            Err(ONLY_WINDOWS.into())
        }
        pub fn type_here(&mut self, _text: &str, _submit: bool, _real: bool) -> Result<Done, String> {
            Err(ONLY_WINDOWS.into())
        }
        pub fn press_key(&mut self, _spec: &super::KeySpec, _real: bool) -> Result<Done, String> {
            Err(ONLY_WINDOWS.into())
        }
        pub fn use_cdp(&mut self, _cdp: Cdp) {}
        pub fn on_nemu_chrome(&self) -> bool {
            false
        }
        pub fn title(&self) -> String {
            String::new()
        }
        pub fn app_name(&self) -> String {
            String::new()
        }
        pub fn windows(&mut self, _blocked: &[String]) -> Result<Vec<Window>, String> {
            Err(ONLY_WINDOWS.into())
        }
        pub fn switch(&mut self, _id: usize, _blocked: &[String]) -> Result<(), String> {
            Err(ONLY_WINDOWS.into())
        }
        pub fn read(&mut self) -> Result<Vec<Item>, String> {
            Err(ONLY_WINDOWS.into())
        }
        pub fn locate(&self, _id: usize) -> Result<Item, String> {
            Err(ONLY_WINDOWS.into())
        }
        pub fn press(&mut self, _id: usize) -> Result<Done, String> {
            Err(ONLY_WINDOWS.into())
        }
        pub fn click_with_mouse(&self, _at: Point) -> Result<(), String> {
            Err(ONLY_WINDOWS.into())
        }
        pub fn type_into(&mut self, _id: usize, _text: &str) -> Result<Done, String> {
            Err(ONLY_WINDOWS.into())
        }
        pub fn type_with_keyboard(&self, _id: usize, _text: &str) -> Result<bool, String> {
            Err(ONLY_WINDOWS.into())
        }
        pub fn submit(&mut self, _id: usize, _text: &str) -> Result<Done, String> {
            Err(ONLY_WINDOWS.into())
        }
        pub fn press_enter_with_keyboard(&self) -> Result<(), String> {
            Err(ONLY_WINDOWS.into())
        }
        pub fn scroll(&mut self, _wheel: Wheel) -> Result<Done, String> {
            Err(ONLY_WINDOWS.into())
        }
        pub fn scroll_with_mouse(&self, _wheel: Wheel) -> Result<(), String> {
            Err(ONLY_WINDOWS.into())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{best_name, find_shortcut, parse_key, BaseKey};

    #[test]
    fn reads_keys() {
        assert_eq!(parse_key("play_pause").unwrap().key, BaseKey::Media(0xB3));
        assert_eq!(parse_key(" Enter ").unwrap().key, BaseKey::Named(0x0D));
        assert_eq!(parse_key("pagedown").unwrap().key, BaseKey::Named(0x22));
        assert_eq!(parse_key("f5").unwrap().key, BaseKey::Named(0x74));
        let ctrl_f = parse_key("ctrl+f").unwrap();
        assert!(ctrl_f.ctrl && !ctrl_f.alt && ctrl_f.key == BaseKey::Char('f'));
        assert!(!ctrl_f.key.eq(&BaseKey::Char('F')));
        assert_eq!(parse_key("+").unwrap().key, BaseKey::Char('+'));
        assert!(parse_key("ctrl+play_pause").is_err());
        assert!(parse_key("hyper+a").is_err());
        assert!(parse_key("f13").is_err());
        assert!(parse_key("").is_err());
    }

    #[test]
    fn picks_names() {
        let names: Vec<String> = ["電卓", "メモ帳", "MusicBee", "MusicBee のアンインストール", "Microsoft Store"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        assert_eq!(best_name(&names, "メモ帳"), Some(1));
        assert_eq!(best_name(&names, "musicbee"), Some(2));
        assert_eq!(best_name(&names, "store"), Some(4));
        assert_eq!(best_name(&names, "spotify"), None);
    }

    #[test]
    fn finds_music() {
        let root = std::env::temp_dir().join(format!("nemu-find-{}", std::process::id()));
        let album = root.join("Macico").join("はじめてのアルバム");
        std::fs::create_dir_all(&album).unwrap();
        for name in ["02 b.flac", "01 a.mp3", "cover.jpg"] {
            std::fs::write(album.join(name), b"").unwrap();
        }
        let roots = [root.clone()];
        // アーティストのフォルダが先（浅いもの・フォルダが先）
        assert_eq!(super::find_files(&roots, "macico", 5)[0], root.join("Macico"));
        // 言葉が2つなら、両方が道のりに入っていて、最後の言葉が名前に入っているもの
        assert_eq!(super::find_files(&roots, "macico アルバム", 5), vec![album.clone()]);
        assert!(super::find_files(&roots, "ない名前", 5).is_empty());
        // フォルダを渡すと、中の音楽のファイルを名前の順に（画像は入れない）
        assert_eq!(super::media_files(&[root.join("Macico")]), vec![album.join("01 a.mp3"), album.join("02 b.flac")]);
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn finds_shortcuts() {
        let dir = std::env::temp_dir().join(format!("nemu-shortcuts-{}", std::process::id()));
        let programs = dir.join("Programs").join("MusicBee");
        std::fs::create_dir_all(&programs).unwrap();
        for name in ["MusicBee.lnk", "Uninstall MusicBee.lnk", "MusicBee Help.lnk", "readme.txt"] {
            std::fs::write(programs.join(name), b"").unwrap();
        }
        std::fs::write(dir.join("メモ帳.lnk"), b"").unwrap();
        let found = |name: &str| find_shortcut(std::slice::from_ref(&dir), name).map(|p| p.file_name().unwrap().to_string_lossy().into_owned());
        assert_eq!(found("musicbee").as_deref(), Some("MusicBee.lnk"));
        assert_eq!(found("music").as_deref(), Some("MusicBee.lnk"));
        assert_eq!(found("help").as_deref(), Some("MusicBee Help.lnk"));
        assert_eq!(found("メモ帳").as_deref(), Some("メモ帳.lnk"));
        assert_eq!(found("spotify"), None);
        assert_eq!(found(" "), None);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}

/// 実機で、裏操作でどのアプリをどこまで扱えるかを確かめる（#187）。Windows で
/// `cargo test probe -- --ignored --nocapture --test-threads=1` を実行する。
/// 開いているウィンドウを読むだけでなく、%TEMP% に作ったテスト用のファイルをメモ帳で開いて文字を入れ、電卓を開いて最小化する。
/// MusicBee が開いていれば、再生・一時停止をやり方ごとに試し、音が変わったらすぐ同じやり方で元に戻す。保存・送信のような取り消せない操作はしない。
/// 使う人の作業をじゃましていないか（前のウィンドウとマウスの位置が変わらないか）も、操作ごとに見る。
/// 出すのは数・種類・はい/いいえだけ（ほかのアプリのボタンの名前・ウィンドウのタイトル・入っている文字は出さない）
#[cfg(all(test, windows))]
mod probe {
    use std::collections::BTreeMap;
    use std::time::{Duration, Instant};

    use uiautomation::types::TreeScope;
    use uiautomation::{UIAutomation, UIElement};
    use windows::Win32::Foundation::{HWND, LPARAM, POINT, WPARAM};
    use windows::Win32::UI::WindowsAndMessaging::{GetCursorPos, GetForegroundWindow};

    use super::windows_impl::{loudness, process_name, send_media_key, smtc_command};
    use super::{Done, Item, Screen};

    /// 使う人から見た状態（前にあるウィンドウとマウスの位置）
    fn user_state() -> (isize, (i32, i32)) {
        unsafe {
            let front = GetForegroundWindow().0 as isize;
            let mut p = POINT::default();
            let _ = GetCursorPos(&mut p);
            (front, (p.x, p.y))
        }
    }

    /// 操作を1つして、できたか・かかった時間・使う人の作業をじゃましたかを出す（結果の中身は出さない）
    fn step<T>(label: &str, f: impl FnOnce() -> Result<T, String>) -> Option<T> {
        let before = user_state();
        let since = Instant::now();
        let result = f();
        let after = user_state();
        let took = since.elapsed().as_millis();
        let front = if before.0 == after.0 { "前のウィンドウそのまま" } else { "前のウィンドウが変わった" };
        let mouse = if before.1 == after.1 { "マウスそのまま" } else { "マウスが動いた" };
        match &result {
            Ok(_) => println!("  [{label}] OK（{took} ms、{front}、{mouse}）"),
            Err(_) => println!("  [{label}] だめ（{took} ms、{front}、{mouse}）"),
        }
        result.ok()
    }

    fn kinds(items: &[Item]) -> String {
        let mut count: BTreeMap<&str, usize> = BTreeMap::new();
        for i in items {
            *count.entry(i.kind).or_default() += 1;
        }
        count.iter().map(|(k, n)| format!("{k} {n}")).collect::<Vec<_>>().join("、")
    }

    /// いちばん上のウィンドウのうち、`pick` に合うもの
    fn top_window(pick: impl Fn(&str, &str) -> bool) -> Option<UIElement> {
        let automation = UIAutomation::new().ok()?;
        let root = automation.get_root_element().ok()?;
        let all = root.find_all(TreeScope::Children, &automation.create_true_condition().ok()?).ok()?;
        all.into_iter().find(|w| {
            let app = w.get_process_id().map(process_name).unwrap_or_default().to_lowercase();
            let title = w.get_name().unwrap_or_default().to_lowercase();
            pick(&app, &title)
        })
    }

    fn hwnd(window: &UIElement) -> Option<HWND> {
        window.get_native_window_handle().ok().filter(|h| !h.is_invalid()).map(Into::into)
    }

    fn sound(pid: u32) -> &'static str {
        match loudness(pid, 15) {
            None => "音のセッションなし",
            Some(v) if v > 0.001 => "鳴っている",
            Some(_) => "鳴っていない",
        }
    }

    /// Windows の再生コントロール（SMTC）に出ているアプリと状態（4=再生中、5=一時停止、3=停止）
    fn smtc_sessions() -> Vec<(String, i32)> {
        use windows::Media::Control::GlobalSystemMediaTransportControlsSessionManager as Manager;
        let Ok(manager) = Manager::RequestAsync().and_then(|a| a.join()) else { return Vec::new() };
        let Ok(sessions) = manager.GetSessions() else { return Vec::new() };
        (0..sessions.Size().unwrap_or(0))
            .filter_map(|i| sessions.GetAt(i).ok())
            .map(|s| {
                let id = s.SourceAppUserModelId().map(|h| h.to_string()).unwrap_or_default();
                let status = s.GetPlaybackInfo().and_then(|p| p.PlaybackStatus()).map(|p| p.0).unwrap_or(-1);
                (id, status)
            })
            .collect()
    }

    /// ウィンドウに WM_APPCOMMAND（再生・一時停止）を送る。アプリが受け取ったと答えたら true
    fn app_command(window: HWND) -> bool {
        use windows::Win32::UI::WindowsAndMessaging::{SendMessageTimeoutW, SMTO_ABORTIFHUNG, WM_APPCOMMAND};
        const APPCOMMAND_MEDIA_PLAY_PAUSE: isize = 14;
        let mut answer = 0usize;
        unsafe {
            SendMessageTimeoutW(
                window,
                WM_APPCOMMAND,
                WPARAM(window.0 as usize),
                LPARAM(APPCOMMAND_MEDIA_PLAY_PAUSE << 16),
                SMTO_ABORTIFHUNG,
                1000,
                Some(&mut answer),
            );
        }
        answer != 0
    }

    /// テスト用のファイルを %TEMP% に作り、メモ帳で開いて、そのウィンドウを選ぶ
    fn open_test_file(screen: &mut Screen, name: &str, text: &str) -> Option<()> {
        let path = std::env::temp_dir().join(name);
        std::fs::write(&path, text).ok()?;
        std::process::Command::new("notepad.exe").arg(&path).spawn().ok()?;
        let stem = name.trim_end_matches(".txt").to_lowercase();
        for _ in 0..20 {
            std::thread::sleep(Duration::from_millis(500));
            let windows = screen.windows(&[]).ok()?;
            if let Some(w) = windows.iter().find(|w| w.title.to_lowercase().contains(&stem)) {
                return screen.switch(w.id, &[]).ok();
            }
        }
        None
    }

    /// 選んでいるメモ帳の本文（検索欄でない、入れられるもの）
    fn notepad_text(screen: &mut Screen) -> Option<Item> {
        let items = screen.read().ok()?;
        items.into_iter().find(|i| i.kind == "textbox" && i.name != "検索" && i.name != "Search")
    }

    #[test]
    #[ignore]
    fn probe_apps() {
        let mut screen = Screen::new().expect("UI Automation を使えない");

        println!("== 1. いま開いているウィンドウを読む（読むだけ。0 個なら少し待って読み直すようにした）");
        let since = Instant::now();
        let windows = screen.windows(&[]).expect("ウィンドウの一覧を読めない");
        println!("  ウィンドウの一覧：{} 個、{} ms", windows.len(), since.elapsed().as_millis());
        println!("  最小化しているウィンドウ：{} 個（一覧に出るようにした）", windows.iter().filter(|w| w.minimized).count());
        for w in windows.iter().filter(|w| w.id != 0 && !w.minimized) {
            if screen.switch(w.id, &[]).is_err() {
                continue;
            }
            let since = Instant::now();
            match screen.read() {
                Ok(items) => {
                    println!("  {}：{} 個（{}）{} ms", w.app, items.len(), kinds(&items), since.elapsed().as_millis())
                }
                Err(_) => println!("  {}：読めない", w.app),
            }
        }

        println!("== 2. メモ帳：複数行の文が入ったテスト用ファイルに文字を入れる（消さずに足すはず）");
        if step("テスト用ファイルを開く", || open_test_file(&mut screen, "nemu-probe-long.txt", "1行目\r\n2行目\r\n3行目").ok_or(String::new())).is_some() {
            std::thread::sleep(Duration::from_secs(1));
            match notepad_text(&mut screen) {
                Some(text) if text.value.as_deref().unwrap_or("").contains("1行目") => {
                    let id = text.id;
                    if let Some(done) = step("文字を入れる", || screen.type_into(id, "追加")) {
                        println!("  やり方：{done:?}（Added なら、消さずに足した）");
                    }
                    std::thread::sleep(Duration::from_millis(500));
                    let after = notepad_text(&mut screen).and_then(|t| t.value).unwrap_or_default();
                    println!("  もとの文が残っている：{}", after.contains("1行目") && after.contains("3行目"));
                    println!("  足した文字が入った：{}", after.contains("追加"));
                }
                Some(_) => println!("  本文がテスト用ファイルの中身ではなかったので、入れなかった"),
                None => println!("  本文が見つからない"),
            }
        }
        println!("== 3. メモ帳：空のテスト用ファイルに文字を入れる（置きかえで入るはず）");
        if step("テスト用ファイルを開く", || open_test_file(&mut screen, "nemu-probe-empty.txt", "").ok_or(String::new())).is_some() {
            std::thread::sleep(Duration::from_secs(1));
            match notepad_text(&mut screen) {
                Some(text) if text.value.as_deref().unwrap_or("").is_empty() => {
                    let id = text.id;
                    if let Some(done) = step("文字を入れる", || screen.type_into(id, "NEMU のテスト")) {
                        println!("  やり方：{done:?}");
                    }
                    let after = notepad_text(&mut screen).and_then(|t| t.value).unwrap_or_default();
                    println!("  入った：{}", after == "NEMU のテスト");
                }
                Some(_) => println!("  本文が空ではなかったので、入れなかった"),
                None => println!("  本文が見つからない"),
            }
            println!("  （メモ帳は保存せずに開いたままにする）");
        }

        println!("== 4. 電卓：open_app の速さ → 最小化して一覧から選び直す");
        if step("電卓を開く（open_app）", || screen.open_app("電卓", &[]).or_else(|_| screen.open_app("calculator", &[]))).is_some() {
            let items = screen.read().unwrap_or_default();
            println!("  {} 個（{}）", items.len(), kinds(&items));
            let calc = top_window(|_, title| title.contains("電卓") || title.contains("calculator"));
            if let Some(h) = calc.as_ref().and_then(hwnd) {
                use windows::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_SHOWMINNOACTIVE};
                let _ = unsafe { ShowWindow(h, SW_SHOWMINNOACTIVE) };
                std::thread::sleep(Duration::from_secs(1));
                let windows = screen.windows(&[]).unwrap_or_default();
                match windows.iter().find(|w| w.title.contains("電卓") || w.title.to_lowercase().contains("calculator")) {
                    Some(w) => {
                        println!("  最小化した電卓が一覧に出た（最小化の印：{}）", w.minimized);
                        let id = w.id;
                        step("選ぶ（元の大きさに戻す）", || screen.switch(id, &[]));
                        let items = screen.read().unwrap_or_default();
                        println!("  戻して読めた：{} 個", items.len());
                    }
                    None => println!("  最小化した電卓が一覧に出ない"),
                }
            }
        }

        println!("== 4b. 画像で見る：電卓を撮る（後ろにあっても撮れるか）→ %TEMP%\\nemu-probe-see-calc.jpg に保存");
        let windows = screen.windows(&[]).unwrap_or_default();
        if let Some(w) = windows.iter().find(|w| w.title.contains("電卓") || w.title.to_lowercase().contains("calculator")) {
            let id = w.id;
            let _ = screen.switch(id, &[]);
            if let Some((jpeg, width, height)) = step("撮る", || screen.see()) {
                let path = std::env::temp_dir().join("nemu-probe-see-calc.jpg");
                let _ = std::fs::write(&path, &jpeg);
                println!("  {width}×{height}、{} KB", jpeg.len() / 1024);
            }
        }

        println!("== 5. MusicBee（開いていれば）：再生・一時停止をやり方ごとに試す。音が変わったら同じやり方で戻す");
        let sessions = smtc_sessions();
        println!("  Windows の再生コントロールに出ているアプリ：{sessions:?}（4=再生中、5=一時停止、3=停止）");
        let Some(bee) = top_window(|app, _| app.contains("musicbee")) else {
            println!("  MusicBee は開いていない");
            return;
        };
        let pid = bee.get_process_id().unwrap_or(0);
        let window = hwnd(&bee);
        let try_way = |label: &str, press: &mut dyn FnMut() -> Result<String, String>| {
            let before = sound(pid);
            let said = step(label, &mut *press).unwrap_or_default();
            std::thread::sleep(Duration::from_millis(800));
            let after = sound(pid);
            println!("    答え：{said}／音：{before} → {after}");
            if before != after {
                let _ = press();
                std::thread::sleep(Duration::from_millis(800));
                println!("    同じやり方でもう一度押した → {}", sound(pid));
            }
        };
        try_way("再生コントロール（SMTC）", &mut || {
            smtc_command(0xB3, "MusicBee.exe").map(|ok| format!("受けた={ok}")).map_err(|e| e.to_string())
        });
        if let Some(h) = window {
            try_way("WM_APPCOMMAND をウィンドウに送る", &mut || Ok(format!("受けた={}", app_command(h))));
        }
        try_way("メディアキー（拡張キーの印つき）", &mut || send_media_key(0xB3).map(|_| String::new()));
        let windows = screen.windows(&[]).unwrap_or_default();
        if let Some(w) = windows.iter().find(|w| w.app.to_lowercase().contains("musicbee")) {
            let id = w.id;
            let _ = screen.switch(id, &[]);
            try_way("NEMU. の press_key（実際に使うやり方）", &mut || {
                screen
                    .press_key(&super::parse_key("play_pause").unwrap(), false)
                    .map(|d| format!("{d:?}"))
            });
        }
        println!("== 6. MusicBee を画像で見る → %TEMP%\\nemu-probe-see-musicbee.jpg に保存（中身は出さない）");
        let windows = screen.windows(&[]).unwrap_or_default();
        if let Some(w) = windows.iter().find(|w| w.app.to_lowercase().contains("musicbee")) {
            let id = w.id;
            let _ = screen.switch(id, &[]);
            if let Some((jpeg, width, height)) = step("撮る", || screen.see()) {
                let path = std::env::temp_dir().join("nemu-probe-see-musicbee.jpg");
                let _ = std::fs::write(&path, &jpeg);
                println!("  {width}×{height}、{} KB", jpeg.len() / 1024);
            }
        }
        let _ = Done::Quietly;
    }

    /// どのアプリでも「画像で見る → 座標で押す → 変わったか見る」を試す（AI が一覧の取れないアプリでするのと同じ流れ）。
    /// NEMU_PROBE_APP にアプリかウィンドウの名前の一部。NEMU_PROBE_CLICK に画像の座標「x,y」（なければ撮るだけ）、
    /// NEMU_PROBE_KIND に left / double / right。撮った画像は %TEMP%\nemu-probe-before.jpg・nemu-probe-after.jpg
    #[test]
    #[ignore]
    fn probe_click() {
        let mut screen = Screen::new().expect("UI Automation を使えない");
        let want = std::env::var("NEMU_PROBE_APP").expect("NEMU_PROBE_APP にアプリの名前の一部を入れる").to_lowercase();
        let windows = screen.windows(&[]).expect("ウィンドウの一覧を読めない");
        let Some(w) = windows
            .iter()
            .find(|w| w.app.to_lowercase().contains(&want) || w.title.to_lowercase().contains(&want))
        else {
            println!("  「{want}」のウィンドウがない");
            return;
        };
        let id = w.id;
        println!("== {}（最小化：{}）", w.app, w.minimized);
        println!("  押したときに相手にフォーカスを移す設定（AutoSetFocus）：{:?}（false なら移さない）", screen.auto_set_focus());
        step("選ぶ", || screen.switch(id, &[]));
        let save = |name: &str, jpeg: &[u8]| {
            let path = std::env::temp_dir().join(name);
            let _ = std::fs::write(&path, jpeg);
            path
        };
        let Some((jpeg, width, height)) = step("撮る", || screen.see()) else { return };
        println!("  {width}×{height} → {}", save("nemu-probe-before.jpg", &jpeg).display());
        let Some((x, y)) = std::env::var("NEMU_PROBE_CLICK").ok().and_then(|at| {
            let (x, y) = at.split_once(',')?;
            Some((x.trim().parse::<f64>().ok()?, y.trim().parse::<f64>().ok()?))
        }) else {
            println!("  NEMU_PROBE_CLICK がないので、撮るだけにした");
            return;
        };
        let kind = match std::env::var("NEMU_PROBE_KIND").unwrap_or_default().as_str() {
            "double" => super::ClickKind::Double,
            "right" => super::ClickKind::Right,
            _ => super::ClickKind::Left,
        };
        let Ok(at) = screen.shot_point(x, y) else { return };
        println!("  画像の ({x}, {y}) → 画面の ({}, {})", at.x, at.y);
        if let Some(done) = step("裏で押す", || screen.click_quietly(at, kind)) {
            println!("    やり方：{done:?}（NeedsMouse なら知らせを送れなかった）");
        }
        std::thread::sleep(Duration::from_millis(800));
        if let Some((jpeg, width, height)) = step("もう一度撮る", || screen.see()) {
            println!("  {width}×{height} → {}", save("nemu-probe-after.jpg", &jpeg).display());
        }
    }
}
