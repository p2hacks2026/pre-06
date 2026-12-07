//! 目とNEMU.の手のパーツの Windows 部分：NEMU. が開いた専用の Chrome の画面を UI Automation で読み、マウスとキーボードで操作する。
//! 読めるもの・押せるものは、その Chrome のウィンドウの中だけ（使う人のほかのアプリには触らない）。
//! UI Automation は `uiautomation`、マウスとキーボードは `enigo`（#36 の試作 `prototypes/ai-action/` と同じ）。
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
    /// ページの中のものか（false なら、Chrome 自身のボタン・タブ・アドレスバー）
    #[serde(skip)]
    pub in_page: bool,
}

/// スクロールの向き
#[derive(Debug, Clone, Copy)]
pub enum Wheel {
    Up,
    Down,
}

#[cfg(windows)]
pub use windows_impl::Screen;

#[cfg(not(windows))]
pub use stub::Screen;

#[cfg(windows)]
mod windows_impl {

    use enigo::{Axis, Button, Coordinate, Direction, Enigo, Key, Keyboard, Mouse, Settings};
    use uiautomation::core::UICondition;
    use uiautomation::patterns::UIValuePattern;
    use uiautomation::types::{ControlType, Rect, TreeScope, UIProperty};
    use uiautomation::variants::Variant;
    use uiautomation::{UIAutomation, UIElement};

    use super::{Item, Point, Wheel};

    /// AI に見せる要素の最大数（多すぎると読むのが遅く、AI に渡す文も長くなる）
    const MAX_ITEMS: usize = 150;

    /// 見せる種類と、AI に伝える名前
    const KINDS: [(ControlType, &str); 10] = [
        (ControlType::Button, "button"),
        (ControlType::SplitButton, "button"),
        (ControlType::Hyperlink, "link"),
        (ControlType::Edit, "textbox"),
        (ControlType::ComboBox, "combobox"),
        (ControlType::TabItem, "tab"),
        (ControlType::MenuItem, "menuitem"),
        (ControlType::ListItem, "listitem"),
        (ControlType::CheckBox, "checkbox"),
        (ControlType::RadioButton, "radio"),
    ];

    pub struct Screen {
        automation: UIAutomation,
        pid: u32,
        window: UIElement,
        condition: UICondition,
        /// ページの中身（Document）を探す条件
        document: UICondition,
        /// 最後に読んだ要素（`Item::id` の順）
        last: Vec<(UIElement, Item)>,
    }

    impl Screen {
        /// `pid` の Chrome のウィンドウを読めるようにする
        pub fn attach(pid: u32) -> Result<Self, String> {
            let automation = UIAutomation::new().map_err(err)?;
            let window = find_window(&automation, pid)?;
            let onscreen = automation
                .create_property_condition(UIProperty::IsOffscreen, Variant::from(false), None)
                .map_err(err)?;
            let mut kinds: Option<UICondition> = None;
            for (kind, _) in KINDS {
                let one = automation
                    .create_property_condition(
                        UIProperty::ControlType,
                        Variant::from(kind as i32),
                        None,
                    )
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
                pid,
                window,
                condition,
                document,
                last: Vec::new(),
            })
        }

        /// ウィンドウのタイトル（ふつうはページのタイトル）
        pub fn title(&self) -> String {
            self.window.get_name().unwrap_or_default()
        }

        /// 画面に見えている、押せるもの・入れられるものを読む
        pub fn read(&mut self) -> Result<Vec<Item>, String> {
            // タブを開いたあとなどで、ウィンドウが入れ替わっていることがある
            if self.window.get_bounding_rectangle().is_err() {
                self.window = find_window(&self.automation, self.pid)?;
            }
            let frame = self.window.get_bounding_rectangle().map_err(err)?;
            // ページの中身の範囲（最初の Document がいまのタブのページ）
            let page = self
                .window
                .find_first(TreeScope::Descendants, &self.document)
                .ok()
                .and_then(|d| d.get_bounding_rectangle().ok())
                .filter(|r| r.get_width() > 0 && r.get_height() > 0);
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
            let (element, item) = self
                .last
                .iter()
                .find(|(_, item)| item.id == id)
                .ok_or("その番号はない。read_screen で画面を読み直して")?;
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

        /// `at` を左クリックする。押す前に、その点が Chrome（か NEMU.）の上かを確かめる。マウスは元の場所に戻す
        pub fn click(&self, at: Point) -> Result<(), String> {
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

        /// `id` のもの（入れられるもの）に文字を入れる（Enter は押さない。押すのは `press_enter`）。
        /// 入れられるなら UI Automation で値を入れる（日本語入力の状態に左右されず、クリップボードも使わない。決定 007）。
        /// 入れられないときは、クリックしてキーを送る
        pub fn type_into(&self, id: usize, text: &str) -> Result<(), String> {
            let (element, _) = self
                .last
                .iter()
                .find(|(_, item)| item.id == id)
                .ok_or("その番号はない。read_screen で画面を読み直して")?;
            self.front()?;
            let _ = element.set_focus();
            let set = element
                .get_pattern::<UIValuePattern>()
                .and_then(|p| {
                    p.set_value(text)?;
                    p.get_value()
                })
                .is_ok_and(|v| v == text);
            if !set {
                let mut input = Enigo::new(&Settings::default()).map_err(err)?;
                input.text(text).map_err(err)?;
            }
            Ok(())
        }

        /// Chrome に Enter を押す（入れた文字で検索するとき）
        pub fn press_enter(&self) -> Result<(), String> {
            self.front()?;
            let mut input = Enigo::new(&Settings::default()).map_err(err)?;
            input.key(Key::Return, Direction::Click).map_err(err)
        }

        /// Chrome の真ん中でホイールを回す。マウスは元の場所に戻す
        pub fn scroll(&self, wheel: Wheel) -> Result<(), String> {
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

        /// Chrome を前に出す
        fn front(&self) -> Result<(), String> {
            self.window
                .set_focus()
                .map_err(|_| "Chrome を前に出せなかった".to_string())
        }

        /// その点を受け取るのが Chrome か（ほかのウィンドウに隠れていないか）。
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
            .ok_or_else(|| "Chrome のウィンドウが見つからない".to_string())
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
    use super::{Item, Point, Wheel};

    const ONLY_WINDOWS: &str = "画面を読む・操作するのは Windows だけ";

    pub struct Screen;

    impl Screen {
        pub fn attach(_pid: u32) -> Result<Self, String> {
            Err(ONLY_WINDOWS.into())
        }
        pub fn title(&self) -> String {
            String::new()
        }
        pub fn read(&mut self) -> Result<Vec<Item>, String> {
            Err(ONLY_WINDOWS.into())
        }
        pub fn locate(&self, _id: usize) -> Result<Item, String> {
            Err(ONLY_WINDOWS.into())
        }
        pub fn click(&self, _at: Point) -> Result<(), String> {
            Err(ONLY_WINDOWS.into())
        }
        pub fn type_into(&self, _id: usize, _text: &str) -> Result<(), String> {
            Err(ONLY_WINDOWS.into())
        }
        pub fn press_enter(&self) -> Result<(), String> {
            Err(ONLY_WINDOWS.into())
        }
        pub fn scroll(&self, _wheel: Wheel) -> Result<(), String> {
            Err(ONLY_WINDOWS.into())
        }
    }
}
