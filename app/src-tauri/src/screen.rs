//! 目とNEMU.の手のパーツの Windows 部分：ウィンドウの画面を UI Automation で読み、操作する。
//! はじめはどのウィンドウも読まない。AI が `list_windows` で選んだウィンドウを読む（#187。0 番の NEMU. 専用の Chrome は、選んだときに開く。
//! 設定画面の「触らせないアプリ」に入れたアプリは、一覧に出さず、読まない）。
//!
//! 操作は、本物のマウスカーソルとキーボードを使わないやり方を先に試す（#187。使う人が PC を使い続けられるように）：
//! - 専用の Chrome のページの中：DevTools Protocol（`cdp.rs`）で押す・打つ・Enter・スクロール。アドレスバーは `Page.navigate`
//! - ほかのアプリ・Chrome 自身のボタン：UI Automation の Invoke・Toggle・Select・Expand・既定の操作、文字は SetValue、
//!   Enter はウィンドウに WM_KEYDOWN を送る、スクロールは ScrollPattern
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
}

/// 操作のやり方の結果
#[cfg_attr(not(windows), allow(dead_code))]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Done {
    /// 本物のマウス・キーボードを使わずにできた
    Quietly,
    /// 本物のマウス・キーボードを使わないとできない（まだ何もしていない）
    NeedsMouse,
}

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

#[cfg(windows)]
pub use windows_impl::{fullscreen_app_running, Screen};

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
        /// ページの中身（Document）を探す条件
        document: UICondition,
        /// 最後に読んだ要素（`Item::id` の順）
        last: Vec<(UIElement, Item)>,
        /// 最後に一覧にしたウィンドウ（`Window::id` の順）
        listed: Vec<(UIElement, Window)>,
        /// 専用の Chrome への DevTools Protocol の接続
        cdp: Option<Cdp>,
        /// ウィンドウを選んだか（はじめは何も選んでいない。AI が `list_windows` で選ぶ）
        chosen: bool,
    }

    impl Screen {
        /// まだどのウィンドウも選んでいない状態で始める
        pub fn new() -> Result<Self, String> {
            let automation = UIAutomation::new().map_err(err)?;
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
            let condition = automation
                .create_and_condition(onscreen, kinds.expect("KINDS は空でない"))
                .map_err(err)?;
            let document = automation
                .create_property_condition(UIProperty::ControlType, Variant::from(ControlType::Document as i32), None)
                .map_err(err)?;
            Ok(Self {
                automation,
                chrome_pid: 0,
                pid: 0,
                window,
                condition,
                document,
                last: Vec::new(),
                listed: Vec::new(),
                cdp: None,
                chosen: false,
            })
        }

        /// NEMU. が開いた専用の Chrome（`pid`）を覚える
        pub fn set_chrome(&mut self, pid: u32) {
            self.chrome_pid = pid;
        }

        /// 専用の Chrome をもう開いたか
        pub fn has_chrome(&self) -> bool {
            self.chrome_pid != 0
        }

        /// これから専用の Chrome を読む・操作する
        pub fn use_chrome(&mut self) -> Result<(), String> {
            self.window = find_window(&self.automation, self.chrome_pid)?;
            self.pid = self.chrome_pid;
            self.chosen = true;
            self.last.clear();
            Ok(())
        }

        /// `name` のアプリを、スタートメニューかデスクトップのショートカットから開き、そのウィンドウをこれから読む・操作する。
        /// 開いたアプリの名前とウィンドウのタイトルを返す
        pub fn open_app(&mut self, name: &str, blocked: &[String]) -> Result<String, String> {
            self.windows(blocked)?;
            let before: Vec<u32> = self.listed.iter().filter_map(|(e, _)| e.get_process_id().ok()).collect();
            // 開き方は3つ：スタートメニュー・デスクトップのショートカット → スタートメニューのアプリ一覧（ストアのアプリもふくむ）
            // → 名前のまま（notepad・calc のように、Windows が名前で見つけられるもの）
            let stem = if let Some(shortcut) = super::find_shortcut(&super::shortcut_dirs(), name) {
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
                        .find(|(e, _)| e.get_process_id().is_ok_and(|pid| !before.contains(&pid)))
                });
                if let Some((_, w)) = hit {
                    let w = w.clone();
                    self.switch(w.id, blocked)?;
                    return Ok(format!("{} \"{}\"", w.app, w.title));
                }
            }
            Err(format!("「{stem}」を開いたが、ウィンドウが見つからなかった。list_windows で探して"))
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
            let root = self.automation.get_root_element().map_err(err)?;
            let tops = root
                .find_all(TreeScope::Children, &self.automation.create_true_condition().map_err(err)?)
                .map_err(err)?;
            let mut listed = Vec::new();
            for element in tops {
                let Ok(pid) = element.get_process_id() else { continue };
                if pid == std::process::id() || (self.chrome_pid != 0 && pid == self.chrome_pid) {
                    continue;
                }
                let title = element.get_name().unwrap_or_default().trim().to_string();
                let visible = element
                    .get_bounding_rectangle()
                    .is_ok_and(|r| r.get_width() > 0 && r.get_height() > 0)
                    && !element.is_offscreen().unwrap_or(true);
                if title.is_empty() || !visible {
                    continue;
                }
                let app = process_name(pid);
                if is_blocked(&app, blocked) {
                    continue;
                }
                let window = Window {
                    id: listed.len() + 1,
                    app,
                    title: clip(&title, 80),
                    nemu_chrome: false,
                };
                listed.push((element, window));
            }
            let chrome = Window {
                id: 0,
                app: "chrome.exe".into(),
                title: if self.has_chrome() {
                    find_window(&self.automation, self.chrome_pid)
                        .and_then(|w| w.get_name().map_err(err))
                        .map(|t| clip(&t, 80))
                        .unwrap_or_default()
                } else {
                    "（まだ開いていない。Web のページを見る・操作するときに選ぶと開く）".into()
                },
                nemu_chrome: true,
            };
            let mut windows = vec![chrome];
            windows.extend(listed.iter().map(|(_, w)| w.clone()));
            self.listed = listed;
            Ok(windows)
        }

        /// `windows` の一覧の `id` のウィンドウを、これから読む・操作する
        pub fn switch(&mut self, id: usize, blocked: &[String]) -> Result<(), String> {
            let (element, window) = self
                .listed
                .iter()
                .find(|(_, w)| w.id == id)
                .ok_or("その番号のウィンドウはない。list_windows で一覧を読み直して")?;
            if is_blocked(&window.app, blocked) {
                return Err("そのアプリは、使う人が「触らせない」にしている".into());
            }
            let pid = element.get_process_id().map_err(err)?;
            self.window = element.clone();
            self.pid = pid;
            self.chosen = true;
            self.last.clear();
            Ok(())
        }

        /// 画面に見えている、押せるもの・入れられるものを読む
        pub fn read(&mut self) -> Result<Vec<Item>, String> {
            if !self.chosen {
                return Err("まだウィンドウを選んでいない。list_windows で一覧を見て、read_screen の window に番号を入れる".into());
            }
            // タブを開いたあとなどで、ウィンドウが入れ替わっていることがある
            if self.window.get_bounding_rectangle().is_err() {
                self.window = find_window(&self.automation, self.pid)?;
            }
            let frame = self.window.get_bounding_rectangle().map_err(err)?;
            // ページの中身の範囲（Chrome では、最初の Document がいまのタブのページ）
            let page = self
                .on_nemu_chrome()
                .then(|| self.page_rect())
                .flatten();
            let found = self
                .window
                .find_all(TreeScope::Descendants, &self.condition)
                .map_err(err)?;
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
            Ok(items)
        }

        /// `id` のものが、いまどこにあるか（読んだあとに動いていたら、新しい場所）
        pub fn locate(&self, id: usize) -> Result<Item, String> {
            let (element, item) = self.element(id)?;
            let rect = element
                .get_bounding_rectangle()
                .map_err(|_| "画面が変わって、それはもうない。read_screen で画面を読み直して")?;
            if rect.get_width() <= 0 || element.is_offscreen().unwrap_or(true) {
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
                    let title = self.title();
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
            self.front()?;
            self.check_point(at)?;
            let mut input = Enigo::new(&Settings::default()).map_err(err)?;
            let previous = input.location().map_err(err)?;
            let clicked = input
                .move_mouse(at.x, at.y, Coordinate::Abs)
                .and_then(|_| input.button(Button::Left, Direction::Click))
                .map_err(err);
            let _ = input.move_mouse(previous.0, previous.1, Coordinate::Abs);
            clicked
        }

        /// `id` のもの（入れられるもの）に、本物のキーボードを使わずに文字を入れる（Enter は押さない。押すのは `submit`）。
        /// Chrome のページの中は DevTools Protocol で、ほかは UI Automation（ValuePattern。日本語入力の状態に左右されず、
        /// クリップボードも使わない。決定 007）で入れる
        pub fn type_into(&mut self, id: usize, text: &str) -> Result<Done, String> {
            let item = self.locate(id)?;
            if item.in_page && self.on_nemu_chrome() {
                if let Some((x, y)) = self.css_point(item.at) {
                    let title = self.title();
                    if let Some(cdp) = self.cdp.as_mut() {
                        cdp.click(&title, x, y)?;
                        cdp.replace_text(&title, text)?;
                        return Ok(Done::Quietly);
                    }
                }
            }
            let (element, _) = self.element(id)?;
            let set = element
                .get_pattern::<UIValuePattern>()
                .and_then(|p| {
                    p.set_value(text)?;
                    p.get_value()
                })
                .is_ok_and(|v| v == text);
            Ok(if set { Done::Quietly } else { Done::NeedsMouse })
        }

        /// 本物のキーボードで、`id` のものに文字を打つ（ウィンドウを前に出して、クリックしてから）
        pub fn type_with_keyboard(&self, id: usize, text: &str) -> Result<(), String> {
            let item = self.locate(id)?;
            self.click_with_mouse(item.at)?;
            let mut input = Enigo::new(&Settings::default()).map_err(err)?;
            input.text(text).map_err(err)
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
                return input()?.key(Key::Other(u32::from(vk)), Direction::Click).map(|_| Done::Quietly).map_err(err);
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
            self.window
                .set_focus()
                .map_err(|_| "ウィンドウを前に出せなかった".to_string())
        }

        /// その点を受け取るのが、いまのウィンドウか（ほかのウィンドウに隠れていないか）。
        /// NEMU. のウィンドウは画面全体を覆う透明なウィンドウで、押すときはクリックを下に通すので、隠しているに数えない
        fn check_point(&self, at: Point) -> Result<(), String> {
            let element = self
                .automation
                .element_from_point(uiautomation::types::Point::new(at.x, at.y))
                .map_err(err)?;
            let owner = element.get_process_id().map_err(err)?;
            if owner == self.pid || owner == std::process::id() {
                Ok(())
            } else {
                Err("押す場所が、ほかのウィンドウに隠れている".into())
            }
        }
    }

    /// 全画面のアプリ（ゲーム・動画・スライドの発表など）が前にいるか。いれば NEMU. は見えていない
    pub fn fullscreen_app_running() -> bool {
        use windows::Win32::UI::Shell::{
            SHQueryUserNotificationState, QUNS_BUSY, QUNS_PRESENTATION_MODE, QUNS_RUNNING_D3D_FULL_SCREEN,
        };
        unsafe { SHQueryUserNotificationState() }
            .is_ok_and(|state| [QUNS_BUSY, QUNS_RUNNING_D3D_FULL_SCREEN, QUNS_PRESENTATION_MODE].contains(&state))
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
        use std::os::windows::ffi::OsStrExt;
        use windows::core::{w, PCWSTR};
        use windows::Win32::UI::Shell::ShellExecuteW;
        use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNOACTIVATE;
        let wide: Vec<u16> = target.encode_wide().chain(Some(0)).collect();
        let done = unsafe { ShellExecuteW(None, w!("open"), PCWSTR(wide.as_ptr()), None, None, SW_SHOWNOACTIVATE) };
        // 32 より大きければ開けた（ShellExecute の決まり）
        done.0 as isize > 32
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

    /// プロセスの実行ファイルの名前（chrome.exe など）。読めなければ空
    fn process_name(pid: u32) -> String {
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
            let path = String::from_utf16_lossy(&buffer[..size as usize]);
            path.rsplit(['\\', '/']).next().unwrap_or("").to_string()
        }
    }

    /// 「触らせないアプリ」に入っているか（実行ファイルの名前で、大文字小文字と .exe のあるなしを気にせず比べる）
    fn is_blocked(app: &str, blocked: &[String]) -> bool {
        let name = |s: &str| s.trim().to_lowercase().trim_end_matches(".exe").to_string();
        let app = name(app);
        !app.is_empty() && blocked.iter().any(|b| name(b) == app)
    }

    /// `pid` の、見えているいちばん大きいウィンドウ
    fn find_window(automation: &UIAutomation, pid: u32) -> Result<UIElement, String> {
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
                (area > 0 && !w.is_offscreen().unwrap_or(true)).then_some((area, w))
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
        pub fn has_chrome(&self) -> bool {
            false
        }
        pub fn use_chrome(&mut self) -> Result<(), String> {
            Err(ONLY_WINDOWS.into())
        }
        pub fn open_app(&mut self, _name: &str, _blocked: &[String]) -> Result<String, String> {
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
        pub fn type_with_keyboard(&self, _id: usize, _text: &str) -> Result<(), String> {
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
/// 開いているウィンドウを読むだけでなく、メモ帳と電卓を開いて文字を入れる・ボタンを押す。
/// MusicBee が開いていれば、再生・一時停止を2回押す（元に戻る）。保存・送信のような取り消せない操作はしない。
/// 使う人の作業をじゃましていないか（前のウィンドウとマウスの位置が変わらないか）も、操作ごとに見る。
/// 出すのは数と種類だけ（ほかのアプリのボタンの名前など、中身は出さない）。電卓とメモ帳だけは名前も出す
#[cfg(all(test, windows))]
mod probe {
    use std::collections::BTreeMap;
    use std::time::{Duration, Instant};

    use windows::Win32::Foundation::POINT;
    use windows::Win32::UI::WindowsAndMessaging::{GetCursorPos, GetForegroundWindow};

    use super::{parse_key, Done, Item, Screen, Wheel};

    /// 使う人から見た状態（前にあるウィンドウとマウスの位置）
    fn user_state() -> (isize, (i32, i32)) {
        unsafe {
            let front = GetForegroundWindow().0 as isize;
            let mut p = POINT::default();
            let _ = GetCursorPos(&mut p);
            (front, (p.x, p.y))
        }
    }

    /// 操作を1つして、結果と、使う人の作業をじゃましたかを出す
    fn step<T: std::fmt::Debug>(label: &str, f: impl FnOnce() -> Result<T, String>) -> Option<T> {
        let before = user_state();
        let since = Instant::now();
        let result = f();
        let after = user_state();
        let took = since.elapsed().as_millis();
        let front = if before.0 == after.0 { "前のウィンドウそのまま" } else { "前のウィンドウが変わった" };
        let mouse = if before.1 == after.1 { "マウスそのまま" } else { "マウスが動いた" };
        match &result {
            Ok(v) => println!("  [{label}] OK {v:?}（{took} ms、{front}、{mouse}）"),
            Err(e) => println!("  [{label}] だめ：{e}（{took} ms、{front}、{mouse}）"),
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

    fn find<'a>(items: &'a [Item], names: &[&str]) -> Option<&'a Item> {
        items.iter().find(|i| names.iter().any(|n| i.name == *n))
    }

    #[test]
    #[ignore]
    fn probe_apps() {
        let mut screen = Screen::new().expect("UI Automation を使えない");

        println!("== 1. いま開いているウィンドウを読む（読むだけ）");
        let windows = screen.windows(&[]).expect("ウィンドウの一覧を読めない");
        for w in windows.iter().filter(|w| w.id != 0) {
            if screen.switch(w.id, &[]).is_err() {
                continue;
            }
            let since = Instant::now();
            match screen.read() {
                Ok(items) => println!(
                    "  {}：{} 個（{}）{} ms",
                    w.app,
                    items.len(),
                    kinds(&items),
                    since.elapsed().as_millis()
                ),
                Err(e) => println!("  {}：読めない（{e}）", w.app),
            }
        }

        println!("== 2. メモ帳：開く → 文字を入れる → Enter → もう1行");
        if step("開く", || screen.open_app("メモ帳", &[]).or_else(|_| screen.open_app("notepad", &[]))).is_some() {
            std::thread::sleep(Duration::from_secs(2));
            let items = step("読む", || screen.read()).unwrap_or_default();
            println!("  {} 個（{}）", items.len(), kinds(&items));
            for i in items.iter().filter(|i| i.kind == "textbox") {
                println!("  textbox：「{}」", i.name);
            }
            if let Some(text) = items.iter().find(|i| i.kind == "textbox" && i.name != "検索" && i.name != "Search") {
                let id = text.id;
                step("文字を入れる（ValuePattern）", || screen.type_into(id, "NEMU のテスト"));
                step("Enter（キーの知らせ）", || screen.press_key(&parse_key("enter").unwrap(), false));
                step("1文字（キーの知らせ）", || screen.press_key(&parse_key("a").unwrap(), false));
                let after = step("読み直す", || screen.read()).unwrap_or_default();
                if let Some(t) = after.iter().find(|i| i.id == id) {
                    println!("  入っている文字：{:?}", t.value);
                }
            }
            step("Ctrl+A（裏からは送れないはず）", || screen.press_key(&parse_key("ctrl+a").unwrap(), false));
            println!("  （メモ帳は保存せずに開いたままにする）");
        }

        println!("== 3. 電卓：開く → 1 + 2 = を押す");
        if step("開く", || screen.open_app("電卓", &[]).or_else(|_| screen.open_app("calculator", &[]))).is_some() {
            std::thread::sleep(Duration::from_secs(2));
            let items = step("読む", || screen.read()).unwrap_or_default();
            println!("  {} 個（{}）", items.len(), kinds(&items));
            let names: Vec<&str> = items.iter().take(40).map(|i| i.name.as_str()).collect();
            println!("  名前（最初の 40）：{names:?}");
            for keys in [
                &["1", "One", "１"][..],
                &["プラス", "Plus", "+"][..],
                &["2", "Two", "２"][..],
                &["等号", "Equals", "="][..],
            ] {
                let items = screen.read().unwrap_or_default();
                match find(&items, keys) {
                    Some(item) => {
                        let id = item.id;
                        step(&format!("「{}」を押す", item.name), || screen.press(id));
                    }
                    None => println!("  {keys:?} のボタンが見つからない"),
                }
            }
            let items = screen.read().unwrap_or_default();
            let shown: Vec<&str> = items
                .iter()
                .filter(|i| i.name.contains("表示") || i.name.contains("Display"))
                .map(|i| i.name.as_str())
                .collect();
            println!("  表示：{shown:?}");
            step("Esc（キーの知らせ）", || screen.press_key(&parse_key("escape").unwrap(), false));
        }

        println!("== 4. エクスプローラー：開く → 読む → スクロール");
        if step("開く", || screen.open_app("エクスプローラー", &[]).or_else(|_| screen.open_app("explorer", &[]))).is_some() {
            std::thread::sleep(Duration::from_secs(2));
            let items = step("読む", || screen.read()).unwrap_or_default();
            println!("  {} 個（{}）", items.len(), kinds(&items));
            step("スクロール（ScrollPattern）", || screen.scroll(Wheel::Down));
        }

        println!("== 5. MusicBee（開いていれば）：読む → 再生・一時停止を2回");
        let windows = screen.windows(&[]).unwrap_or_default();
        if let Some(w) = windows.iter().find(|w| w.app.to_lowercase().contains("musicbee")) {
            let id = w.id;
            step("切りかえる", || screen.switch(id, &[]));
            let items = step("読む", || screen.read()).unwrap_or_default();
            println!("  {} 個（{}）", items.len(), kinds(&items));
            println!("  タイトル：{}", screen.title());
            step("play_pause（メディアキー）", || screen.press_key(&parse_key("play_pause").unwrap(), false));
            std::thread::sleep(Duration::from_secs(2));
            println!("  タイトル：{}", screen.title());
            step("play_pause（メディアキー）", || screen.press_key(&parse_key("play_pause").unwrap(), false));
            std::thread::sleep(Duration::from_secs(1));
            println!("  タイトル：{}", screen.title());
            let button = items.iter().find(|i| i.kind == "button").map(|i| i.id);
            if let Some(id) = button {
                println!("  （ボタンはあるが、何が起きるか分からないので押さない）{id}");
            }
        } else {
            println!("  MusicBee は開いていない");
        }
        let _ = Done::Quietly;
    }
}
