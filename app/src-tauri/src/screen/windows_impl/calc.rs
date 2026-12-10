//! 電卓（Windows の標準のもの）を、名前の言語によらず、UI Automation の ID で扱う（`play.rs`。指示書 E）。
//! いまのウィンドウ（`open_app` で選んだもの）の中だけを見る。本物のマウス・キーボードは使わない

use uiautomation::types::{TreeScope, UIProperty};
use uiautomation::variants::Variant;
use uiautomation::UIElement;

use super::input::invoke;
use super::{center, err, Screen};
use crate::perform::Point;

impl Screen {
    fn by_id(&self, id: &str) -> Result<UIElement, String> {
        let condition = self
            .automation
            .create_property_condition(UIProperty::AutomationId, Variant::from(id), None)
            .map_err(err)?;
        self.window
            .find_first(TreeScope::Descendants, &condition)
            .map_err(|_| "電卓の中に、押すボタンが見つからない".to_string())
    }

    /// 電卓にいま出ている数（数字・小数点・符号だけ。読めなければ Err）
    pub fn calc_result(&self) -> Result<String, String> {
        let name = self.by_id("CalculatorResults")?.get_name().map_err(err)?;
        Ok(crate::play::digits(&name))
    }

    /// ID が `id` のボタンの真ん中
    pub fn calc_button(&self, id: &str) -> Result<Point, String> {
        let rect = self.by_id(id)?.get_bounding_rectangle().map_err(err)?;
        if rect.get_width() <= 0 || rect.get_height() <= 0 {
            return Err("電卓のボタンが画面に見えていない".into());
        }
        Ok(center(&rect))
    }

    /// 電卓のウィンドウが、いまいちばん前にあるか
    pub fn calc_in_front(&self) -> bool {
        use windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow;
        self.hwnd().is_ok_and(|h| unsafe { GetForegroundWindow() } == h)
    }

    /// ID が `id` のボタンを押す（フォーカスを動かさない UI Automation の「押す」だけ）
    pub fn calc_press(&self, id: &str) -> Result<(), String> {
        if invoke(&self.by_id(id)?) {
            Ok(())
        } else {
            Err("電卓のボタンを押せなかった".into())
        }
    }
}
