//! よじ上る先（枠のあるもの）を探す：デスクトップのアイコン、アプリや Web の中のボタン・アイコン・ラベルなど。
//! ウィンドウの一覧と重なりの順は画面の地図（`crate::desk`）から取り、前にあるウィンドウから順に UI Automation で読む。
//! ほかのウィンドウに隠れていない上の端だけを返す。
//!
//! 1 つのウィンドウの中は、キャッシュの要求（TreeScope::Subtree）で木をまとめて 1 回で読み、手もとでたどる。
//! たどりながら、スクロールする場所（ScrollPattern のあるもの・ページ表示部分）の外にはみ出たパーツを除く
//! （ブラウザーのページを下へスクロールしたとき、ページの外に出たリンクなど）。パーツの名前も取る。

use uiautomation::core::{UICacheRequest, UICondition};
use uiautomation::types::{ControlType, ElementMode, TreeScope, UIProperty};
use uiautomation::variants::Variant;
use uiautomation::{UIAutomation, UIElement};

use crate::blocked::is_blocked;
use crate::desk::Rect;
use crate::screen::Frame;
use super::system::{client, process_name};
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
/// 見るウィンドウの数（前から）と、1 つのウィンドウから見る枠の数・たどる要素の数
const MAX_WINDOWS: usize = 8;
const MAX_PER_WINDOW: usize = 300;
const MAX_NODES: usize = 6000;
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
    let request = cache_request(&automation)?;
    let own_name = if own == 0 { String::new() } else { process_name(own) };
    // 前にあるウィンドウの見えている枠（タスクバー・最前面のものもふくむ）。この裏に隠れたものは足場にしない
    let mut front: Vec<Rect> = Vec::new();
    let mut found = Vec::new();
    let mut read = 0;
    for window in crate::desk::windows().into_iter().filter(|w| !w.minimized) {
        if started.elapsed().as_secs_f64() > BUDGET || read >= MAX_WINDOWS + 4 {
            break;
        }
        // NEMU. の体のウィンドウは画面全体をおおう透明なウィンドウなので、読まず、ほかのものを隠すものにも数えない
        // （試すときに別の作業コピーの NEMU. が同時に動いていることもあるので、同じ実行ファイルの名前のものも。
        // テストのように体のウィンドウが分からないときのため、`own` のウィンドウで画面をほぼおおうものも体とみなす）
        if window.body {
            continue;
        }
        // NEMU. のチャットと設定のウィンドウは読まないが、後ろのものを隠すものには数える
        if window.pid == own {
            front.push(window.rect);
            continue;
        }
        if !own_name.is_empty() && process_name(window.pid).eq_ignore_ascii_case(&own_name) {
            continue;
        }
        // タスクバーの中は読まない（床としてフロントエンドが持っている）。前にあるものとしてだけ数える
        if !window.taskbar {
            read += 1;
            if read <= MAX_WINDOWS && !is_blocked(&process_name(window.pid), blocked) {
                if let Ok(element) = automation.element_from_handle(hwnd(window.hwnd).into()) {
                    collect(&element, window.rect, &front, &request, scale, &mut found);
                }
            }
        }
        front.push(window.rect);
    }
    // デスクトップのアイコン。入っている Progman は地図に入れていない。いちばん後ろにあるものとして読む
    if started.elapsed().as_secs_f64() <= BUDGET {
        if let Some(icons) = desktop_icons() {
            if let Ok(element) = automation.element_from_handle(icons.into()) {
                if let Ok(frame) = element.get_bounding_rectangle() {
                    collect(&element, rect_of(&frame), &front, &request, scale, &mut found);
                }
            }
        }
    }
    Ok(dedup(found))
}

pub(super) fn hwnd(id: isize) -> windows::Win32::Foundation::HWND {
    windows::Win32::Foundation::HWND(id as _)
}

pub(super) fn rect_of(r: &uiautomation::types::Rect) -> Rect {
    Rect { left: r.get_left(), top: r.get_top(), right: r.get_right(), bottom: r.get_bottom() }
}

/// ウィンドウの中の木をまとめて読むためのキャッシュの要求。読むのは、たどるのに要る属性だけ
pub(super) fn cache_request(automation: &UIAutomation) -> Result<UICacheRequest, String> {
    let request = automation.create_cache_request().map_err(err)?;
    for property in [
        UIProperty::BoundingRectangle,
        UIProperty::ControlType,
        UIProperty::IsOffscreen,
        UIProperty::Name,
        UIProperty::IsScrollPatternAvailable,
    ] {
        request.add_property(property).map_err(err)?;
    }
    request.set_tree_scope(TreeScope::Subtree).map_err(err)?;
    let view: UICondition = automation.get_control_view_condition().map_err(err)?;
    request.set_tree_filter(view).map_err(err)?;
    request.set_element_mode(ElementMode::None).map_err(err)?;
    Ok(request)
}

/// 1 つのウィンドウ（`frame` はその見えている枠）の中の枠のうち、上の端が見えているものを `found` に足す
fn collect(element: &UIElement, frame: Rect, front: &[Rect], request: &UICacheRequest, scale: f64, found: &mut Vec<Frame>) {
    let Ok(root) = element.build_updated_cache(request) else { return };
    let mut walk = Walk { front, scale, found, seen: 0, nodes: 0 };
    walk.children(&root, frame);
}

struct Walk<'a> {
    front: &'a [Rect],
    scale: f64,
    found: &'a mut Vec<Frame>,
    /// 見た枠の種類のものの数
    seen: usize,
    /// たどった要素の数
    nodes: usize,
}

impl Walk<'_> {
    /// `parent` の子を見ていく。`clip` は、そこまでのスクロールする場所を重ねた、見えうる範囲
    fn children(&mut self, parent: &UIElement, clip: Rect) {
        let Ok(children) = parent.get_cached_children() else { return };
        for child in children {
            self.nodes += 1;
            if self.nodes > MAX_NODES || self.seen >= MAX_PER_WINDOW {
                return;
            }
            let Ok(rect) = child.get_cached_bounding_rectangle().map(|r| rect_of(&r)) else { continue };
            let kind = child.get_cached_control_type().ok();
            let offscreen = child.is_cached_offscreen().unwrap_or(false);
            if let Some(name) = kind.and_then(|k| FRAME_KINDS.iter().find(|(c, _)| *c == k)).map(|(_, n)| *n) {
                if !offscreen {
                    self.seen += 1;
                    self.check(&child, rect, clip, name);
                }
            }
            // スクロールする場所（ページ表示部分など）の中身は、その場所の外では見えない
            let scrolls = kind == Some(ControlType::Document)
                || child
                    .get_cached_property_value(UIProperty::IsScrollPatternAvailable)
                    .ok()
                    .and_then(|v: Variant| v.try_into().ok())
                    .unwrap_or(false);
            let inner = if scrolls { clip.intersect(&rect) } else { clip };
            if !inner.is_empty() {
                self.children(&child, inner);
            }
        }
    }

    /// 枠の大きさと、上の端が見えているかを見て、よければ足す
    fn check(&mut self, part: &UIElement, rect: Rect, clip: Rect, kind: &'static str) {
        let w = f64::from(rect.right - rect.left) / self.scale;
        let h = f64::from(rect.bottom - rect.top) / self.scale;
        if !(MIN_WIDTH..=MAX_WIDTH).contains(&w) || !(MIN_HEIGHT..=MAX_HEIGHT).contains(&h) {
            return;
        }
        // 上の端がウィンドウ（とスクロールする場所）の中にあり、前のウィンドウに隠れていないものだけ（その上に立つので）
        let top = rect.top;
        let visible = |x: i32| clip.contains(x, top + 1) && !self.front.iter().any(|f| f.contains(x, top - 1));
        let mid = (rect.left + rect.right) / 2;
        if !(visible(mid) && visible(rect.left + 4) && visible(rect.right - 4)) {
            return;
        }
        let name = part.get_cached_name().unwrap_or_default();
        self.found.push(Frame { left: rect.left, top, right: rect.right, bottom: rect.bottom, kind, name });
    }
}

/// デスクトップのアイコンが並ぶウィンドウ（Progman か WorkerW の中の SHELLDLL_DefView → SysListView32）
pub(super) fn desktop_icons() -> Option<windows::Win32::Foundation::HWND> {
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
        let own = crate::desk::windows()
            .into_iter()
            .find(|w| super::process_name(w.pid).eq_ignore_ascii_case("nemu.exe"))
            .map_or(0, |w| w.pid);
        let found = super::find_frames(own, &[], 1.0).expect("枠を探せない");
        println!("{} 個（{:.2} 秒）", found.len(), started.elapsed().as_secs_f64());
        for f in found.iter().take(60) {
            println!("{:>8} 上 {:>5} 左 {:>5} 幅 {:>4} 高さ {:>4} {}", f.kind, f.top, f.left, f.right - f.left, f.bottom - f.top, f.name);
        }
    }
}
