//! よじ上る先（枠のあるもの）を探す：デスクトップのアイコン、アプリや Web の中のボタン・アイコン・ラベルなど。
//! 前にあるウィンドウから順に UI Automation で読み、ほかのウィンドウに隠れていない上の端だけを返す

use uiautomation::core::UICondition;
use uiautomation::types::{ControlType, Rect, TreeScope, UIProperty};
use uiautomation::variants::Variant;
use uiautomation::{UIAutomation, UIElement};

use crate::blocked::is_blocked;
use crate::screen::Frame;
use super::system::{client, process_name, top_windows_with};
use super::{err, Com};

/// 枠として見る種類
const FRAME_KINDS: [(ControlType, &str); 12] = [
    (ControlType::Button, "button"),
    (ControlType::SplitButton, "button"),
    (ControlType::ListItem, "icon"),
    (ControlType::Hyperlink, "link"),
    (ControlType::Image, "image"),
    (ControlType::Text, "label"),
    (ControlType::TabItem, "tab"),
    (ControlType::MenuItem, "menuitem"),
    (ControlType::CheckBox, "checkbox"),
    (ControlType::RadioButton, "radio"),
    (ControlType::TreeItem, "item"),
    (ControlType::DataItem, "item"),
];
/// 見るウィンドウの数（前から）と、1 つのウィンドウから取る枠の数
const MAX_WINDOWS: usize = 8;
const MAX_PER_WINDOW: usize = 300;
/// 枠の大きさ（画面の物理ピクセルを拡大率で割った値）。小さすぎる・大きすぎる（段落・パネル）ものは足場にしない
const MIN_WIDTH: f64 = 24.0;
const MAX_WIDTH: f64 = 520.0;
const MIN_HEIGHT: f64 = 14.0;
const MAX_HEIGHT: f64 = 260.0;
/// 読むのにかける時間の目安（秒）。越えたら、それまでに見つけたものを返す
const BUDGET: f64 = 1.5;

/// 画面に見えている枠を、前にあるウィンドウから探す。`own` は NEMU. のプロセス（自分の体は足場にしない）、
/// `scale` は拡大率（大きさの判定に使う）
pub fn find_frames(own: u32, blocked: &[String], scale: f64) -> Result<Vec<Frame>, String> {
    let started = std::time::Instant::now();
    let _com = Com::new()?;
    let automation = client()?;
    let condition = frame_condition(&automation)?;
    // タスクバーはツールのウィンドウなので下の一覧に出ないが、いちばん前にある。その裏に隠れたものは足場にしない
    let mut front: Vec<Rect> = taskbars()
        .into_iter()
        .filter_map(|hwnd| automation.element_from_handle(hwnd.into()).ok())
        .filter_map(|bar| bar.get_bounding_rectangle().ok())
        .collect();
    let bars = front.len();
    let own_name = if own == 0 { String::new() } else { process_name(own) };
    let mut found = Vec::new();
    for window in top_windows_with(&[]).into_iter().filter(|w| !w.minimized) {
        if started.elapsed().as_secs_f64() > BUDGET || front.len() >= bars + MAX_WINDOWS + 4 {
            break;
        }
        // NEMU. のウィンドウは画面全体をおおう透明なウィンドウなので、読まず、ほかのものを隠すものにも数えない
        // （試すときに別の作業コピーの NEMU. が同時に動いていることもあるので、同じ実行ファイルの名前のものも）
        if window.pid == own || (!own_name.is_empty() && process_name(window.pid).eq_ignore_ascii_case(&own_name)) {
            continue;
        }
        let Ok(element) = automation.element_from_handle(window.hwnd.into()) else { continue };
        let Ok(frame) = element.get_bounding_rectangle() else { continue };
        if front.len() < bars + MAX_WINDOWS && !is_blocked(&process_name(window.pid), blocked) {
            collect(&element, &frame, &front, &condition, scale, &mut found);
        }
        front.push(frame);
    }
    // デスクトップのアイコン。入っている Progman はツールのウィンドウなので上の一覧に出ない。いちばん後ろにあるものとして読む
    if started.elapsed().as_secs_f64() <= BUDGET {
        if let Some(icons) = desktop_icons() {
            if let Ok(element) = automation.element_from_handle(icons.into()) {
                if let Ok(frame) = element.get_bounding_rectangle() {
                    collect(&element, &frame, &front, &condition, scale, &mut found);
                }
            }
        }
    }
    Ok(dedup(found))
}

/// 1 つのウィンドウ（`frame` はその外枠）の中の枠のうち、上の端が見えているものを `found` に足す
fn collect(element: &UIElement, frame: &Rect, front: &[Rect], condition: &UICondition, scale: f64, found: &mut Vec<Frame>) {
    let Ok(parts) = element.find_all(TreeScope::Descendants, condition) else { return };
    for part in parts.into_iter().take(MAX_PER_WINDOW) {
        let Ok(rect) = part.get_bounding_rectangle() else { continue };
        let w = f64::from(rect.get_width()) / scale;
        let h = f64::from(rect.get_height()) / scale;
        if !(MIN_WIDTH..=MAX_WIDTH).contains(&w) || !(MIN_HEIGHT..=MAX_HEIGHT).contains(&h) {
            continue;
        }
        // 上の端がウィンドウの中にあり、前のウィンドウに隠れていないものだけ（その上に立つので）
        let top = rect.get_top();
        let (left, right) = (rect.get_left(), rect.get_right());
        let mid = (left + right) / 2;
        let visible = |x: i32| contains(frame, x, top + 1) && !front.iter().any(|f| contains(f, x, top - 1));
        if !(visible(mid) && visible(left + 4) && visible(right - 4)) {
            continue;
        }
        let kind = part
            .get_control_type()
            .ok()
            .and_then(|c| FRAME_KINDS.iter().find(|(k, _)| *k == c))
            .map_or("other", |(_, name)| name);
        found.push(Frame { left, top, right, bottom: rect.get_bottom(), kind });
    }
}

/// タスクバー（メインと、ほかの画面のもの）
fn taskbars() -> Vec<windows::Win32::Foundation::HWND> {
    use windows::core::w;
    use windows::Win32::UI::WindowsAndMessaging::{FindWindowExW, IsWindowVisible};
    let mut all = Vec::new();
    unsafe {
        if let Ok(main) = FindWindowExW(None, None, w!("Shell_TrayWnd"), None) {
            all.push(main);
        }
        let mut after = None;
        while let Ok(next) = FindWindowExW(None, after, w!("Shell_SecondaryTrayWnd"), None) {
            all.push(next);
            after = Some(next);
        }
        all.retain(|&h| IsWindowVisible(h).as_bool());
    }
    all
}

/// デスクトップのアイコンが並ぶウィンドウ（Progman か WorkerW の中の SHELLDLL_DefView → SysListView32）
fn desktop_icons() -> Option<windows::Win32::Foundation::HWND> {
    use windows::core::w;
    use windows::Win32::UI::WindowsAndMessaging::{FindWindowExW, IsWindowVisible};
    unsafe {
        let mut view = FindWindowExW(None, None, w!("Progman"), None)
            .and_then(|progman| FindWindowExW(Some(progman), None, w!("SHELLDLL_DefView"), None))
            .ok();
        // 壁紙のスライドショーなどのあとは、WorkerW の中に移っている
        let mut worker = None;
        while view.is_none() {
            let Ok(next) = FindWindowExW(None, worker, w!("WorkerW"), None) else { break };
            worker = Some(next);
            view = FindWindowExW(Some(next), None, w!("SHELLDLL_DefView"), None).ok();
        }
        let list = FindWindowExW(Some(view?), None, w!("SysListView32"), None).ok()?;
        IsWindowVisible(list).as_bool().then_some(list)
    }
}

fn frame_condition(automation: &UIAutomation) -> Result<UICondition, String> {
    let onscreen = automation
        .create_property_condition(UIProperty::IsOffscreen, Variant::from(false), None)
        .map_err(err)?;
    let mut kinds: Option<UICondition> = None;
    for (kind, _) in FRAME_KINDS {
        let one = automation
            .create_property_condition(UIProperty::ControlType, Variant::from(kind as i32), None)
            .map_err(err)?;
        kinds = Some(match kinds {
            Some(all) => automation.create_or_condition(all, one).map_err(err)?,
            None => one,
        });
    }
    automation
        .create_and_condition(onscreen, kinds.expect("FRAME_KINDS は空でない"))
        .map_err(err)
}

fn contains(r: &Rect, x: i32, y: i32) -> bool {
    x >= r.get_left() && x < r.get_right() && y >= r.get_top() && y < r.get_bottom()
}

/// ほぼ同じ上の端で横に重なっているもの（アイコンとその中の画像・文字など）は、いちばん広いものだけ残す
fn dedup(mut all: Vec<Frame>) -> Vec<Frame> {
    all.sort_by_key(|f| std::cmp::Reverse(f.right - f.left));
    let mut kept: Vec<Frame> = Vec::new();
    for f in all {
        let same = kept.iter().any(|k| {
            (k.top - f.top).abs() <= 6 && f.left < k.right && k.left < f.right
        });
        if !same {
            kept.push(f);
        }
    }
    kept
}

#[cfg(test)]
mod tests {
    /// 実機で、いま画面に見えている枠を数えて出す（`cargo test prints_frames -- --ignored --nocapture`）
    #[test]
    #[ignore]
    fn prints_frames() {
        let started = std::time::Instant::now();
        // NEMU. が動いていれば、アプリと同じようにそのウィンドウを飛ばす
        let own = super::top_windows_with(&[])
            .into_iter()
            .find(|w| super::process_name(w.pid).eq_ignore_ascii_case("nemu.exe"))
            .map_or(0, |w| w.pid);
        let found = super::find_frames(own, &[], 1.0).expect("枠を探せない");
        println!("{} 個（{:.2} 秒）", found.len(), started.elapsed().as_secs_f64());
        for f in found.iter().take(60) {
            println!("{:>8} 上 {:>5} 左 {:>5} 幅 {:>4} 高さ {:>4}", f.kind, f.top, f.left, f.right - f.left, f.bottom - f.top);
        }
    }
}
