//! 地面認識モード（#332）の、ウィンドウの中の地面：タイトルバー・タブの列・ツールバー・メニューバー・ステータスバーの上の端、
//! 左右に並んだパネルの境目の上の端、ウィンドウの幅いっぱいの名前のない帯、幅の広い入力欄（アドレスバーなど）の上の端。NEMU. が立っても自然に見える、横に長くて動かないものだけを選ぶ。
//! ページ表示部分の中身（スクロールすると動く）・文字のラベル・小さなボタンは地面にしない（ボタンやアイコンは、よじ上る先としてだけ使う）。
//! ウィンドウの一覧と重なりの順は画面の地図（`crate::desk`）、木の読み方は `frames.rs` と同じ（キャッシュで 1 回で読む）。

use uiautomation::core::UICacheRequest;
use uiautomation::types::{ControlType, UIProperty};
use uiautomation::variants::Variant;
use uiautomation::UIElement;

use super::frames::{cache_request, hwnd, rect_of};
use super::system::{client, process_name};
use super::Com;
use crate::blocked::is_blocked;
use crate::desk::{self, Rect};
use crate::screen::Ground;

/// 地面にする帯の種類
const BAND_KINDS: [(ControlType, &str); 7] = [
    (ControlType::TitleBar, "titlebar"),
    (ControlType::Tab, "tabs"),
    (ControlType::ToolBar, "toolbar"),
    // Windows 11 のエクスプローラーのツールバー（ApplicationBar）
    (ControlType::AppBar, "toolbar"),
    (ControlType::MenuBar, "menubar"),
    (ControlType::StatusBar, "statusbar"),
    (ControlType::Header, "header"),
];
/// 帯の大きさ（CSS ピクセル）。NEMU. の足幅の 3 倍くらいより短いものは地面にしない
const MIN_BAND_WIDTH: f64 = 120.0;
const MIN_BAND_HEIGHT: f64 = 12.0;
/// パネルの境目：ウィンドウの幅のこれだけ以上あり、これより高いパネルの上の端
const MIN_PANE_SHARE: f64 = 0.4;
const MIN_PANE_HEIGHT: f64 = 80.0;
/// 名前のない帯：WinUI のアプリ（Windows 11 のメモ帳など）は、ツールバーやステータスバーをただの Pane で出す。
/// ウィンドウの幅のこれだけ以上あり、高さがこの範囲（CSS ピクセル）の Pane は、帯として地面にする
const MIN_BAR_SHARE: f64 = 0.9;
const BAR_HEIGHT: std::ops::RangeInclusive<f64> = 20.0..=80.0;
/// 入力欄（アドレスバーなど）は、これより幅が広いものだけ地面にする（CSS ピクセル）
const MIN_FIELD_WIDTH: f64 = 200.0;
/// ウィンドウの上のふちからこれより近い（CSS ピクセル）ものは、ふちそのもの（腰かけるふちで足りている）
const NEAR_TOP: f64 = 6.0;
/// 見えている部分がこれより短いところは捨てる（CSS ピクセル）
const MIN_OPEN: f64 = 40.0;
/// 見るウィンドウの数・1 つのウィンドウでたどる要素の数・かける時間の目安（秒）
const MAX_WINDOWS: usize = 6;
const MAX_NODES: usize = 4000;
const BUDGET: f64 = 1.2;

/// 画面に見えているウィンドウの中の地面を、前にあるウィンドウから探す
pub fn find_grounds(own: u32, blocked: &[String], scale: f64) -> Result<Vec<Ground>, String> {
    let started = std::time::Instant::now();
    let _com = Com::new()?;
    let automation = client()?;
    let request = cache_request(&automation)?;
    let own_name = if own == 0 { String::new() } else { process_name(own) };
    let mut front: Vec<Rect> = Vec::new();
    let mut found = Vec::new();
    let mut read = 0;
    for window in desk::windows().into_iter().filter(|w| !w.minimized) {
        if started.elapsed().as_secs_f64() > BUDGET {
            break;
        }
        if window.body {
            continue;
        }
        // NEMU. のチャットと設定のウィンドウは読まないが、後ろの地面を隠すものには数える
        if window.pid == own {
            front.push(window.rect);
            continue;
        }
        if !own_name.is_empty() && process_name(window.pid).eq_ignore_ascii_case(&own_name) {
            continue;
        }
        if !window.taskbar && read < MAX_WINDOWS {
            read += 1;
            if !is_blocked(&process_name(window.pid), blocked) {
                if let Ok(element) = automation.element_from_handle(hwnd(window.hwnd).into()) {
                    let mut walk = Walk {
                        window: window.hwnd,
                        frame: window.rect,
                        front: &front,
                        scale,
                        found: &mut found,
                        nodes: 0,
                    };
                    walk.start(&element, &request);
                }
            }
        }
        front.push(window.rect);
    }
    Ok(merge(found, scale))
}

struct Walk<'a> {
    window: isize,
    frame: Rect,
    front: &'a [Rect],
    scale: f64,
    found: &'a mut Vec<Ground>,
    nodes: usize,
}

impl Walk<'_> {
    fn start(&mut self, element: &UIElement, request: &UICacheRequest) {
        let Ok(root) = element.build_updated_cache(request) else { return };
        self.children(&root, self.frame);
    }

    /// `clip` はそこまでの親の枠を重ねた、見えうる範囲。スクロールする場所の中へは入らない（中身はスクロールで動く）
    fn children(&mut self, parent: &UIElement, clip: Rect) {
        let Ok(children) = parent.get_cached_children() else { return };
        for child in children {
            self.nodes += 1;
            if self.nodes > MAX_NODES {
                return;
            }
            let Ok(rect) = child.get_cached_bounding_rectangle().map(|r| rect_of(&r)) else { continue };
            if child.is_cached_offscreen().unwrap_or(false) {
                continue;
            }
            let kind = child.get_cached_control_type().ok();
            let scrolls = kind == Some(ControlType::Document)
                || child
                    .get_cached_property_value(UIProperty::IsScrollPatternAvailable)
                    .ok()
                    .and_then(|v: Variant| v.try_into().ok())
                    .unwrap_or(false);
            if scrolls {
                continue;
            }
            if let Some(k) = kind {
                self.check(&child, k, rect, clip);
            }
            let inner = clip.intersect(&rect);
            if !inner.is_empty() {
                self.children(&child, inner);
            }
        }
    }

    fn check(&mut self, part: &UIElement, kind: ControlType, rect: Rect, clip: Rect) {
        let css = |v: i32| f64::from(v) / self.scale;
        let width = css(rect.right - rect.left);
        let height = css(rect.bottom - rect.top);
        let name = if let Some((_, n)) = BAND_KINDS.iter().find(|(k, _)| *k == kind) {
            if width < MIN_BAND_WIDTH || height < MIN_BAND_HEIGHT {
                return;
            }
            *n
        } else if kind == ControlType::Pane {
            let share = f64::from(rect.right - rect.left) / f64::from((self.frame.right - self.frame.left).max(1));
            let below_top = css(rect.top - self.frame.top);
            let above_bottom = css(self.frame.bottom - rect.top);
            if share >= MIN_BAR_SHARE && BAR_HEIGHT.contains(&height) {
                "bar"
            } else if share < MIN_PANE_SHARE || height < MIN_PANE_HEIGHT || below_top < 24.0 || above_bottom < 40.0 {
                return;
            } else {
                "panel"
            }
        } else if kind == ControlType::Edit {
            if width < MIN_FIELD_WIDTH || height < MIN_BAND_HEIGHT {
                return;
            }
            "field"
        } else {
            return;
        };
        if css(rect.top - self.frame.top).abs() < NEAR_TOP || !clip.contains(rect.left.max(clip.left), rect.top) {
            return;
        }
        let left = rect.left.max(clip.left);
        let right = rect.right.min(clip.right);
        let min = (MIN_OPEN * self.scale) as i32;
        let open = desk::open_spans(left, right, rect.top, self.front, min);
        if open.is_empty() {
            return;
        }
        self.found.push(Ground {
            window: self.window,
            kind: name,
            name: part.get_cached_name().unwrap_or_default(),
            left,
            top: rect.top,
            right,
            bottom: rect.bottom,
            offset: (rect.left - self.frame.left, rect.top - self.frame.top),
            open,
        });
    }
}

/// 同じウィンドウで、近い高さに横に重なっている地面をまとめる（`scale` は拡大率）。
/// 残す順は、名前のある地面（ツールバーなど）→ 名前のない帯 → パネルの境目。その中では広いものを先に。
/// - ほぼ同じ高さ（`SAME` CSS ピクセル以内）なら、先に残したものだけにする
/// - 名前のない帯は名前のある地面の、パネルの境目は名前のある地面と帯の、すぐ上下（`NEAR` CSS ピクセル以内）なら省く
///   （ツールバーの真下のパネルのように、線が何本も並んで、どこが地面か分かりにくくなるため）
///
/// どちらも、相手が自分の幅の半分以上に重なっているときだけ（短いメニューバーのために、広い帯を省かない）
fn merge(mut all: Vec<Ground>, scale: f64) -> Vec<Ground> {
    const SAME: f64 = 8.0;
    const NEAR: f64 = 48.0;
    let rank = |g: &Ground| match g.kind {
        "panel" => 2,
        "bar" => 1,
        _ => 0,
    };
    all.sort_by_key(|g| (rank(g), std::cmp::Reverse(g.right - g.left)));
    let mut kept: Vec<Ground> = Vec::new();
    for g in all {
        let near = |k: &Ground, css: f64| {
            k.window == g.window && f64::from((k.top - g.top).abs()) <= css * scale && g.left < k.right && k.left < g.right
        };
        let covers = |k: &Ground| (k.right.min(g.right) - k.left.max(g.left)) * 2 >= g.right - g.left;
        let dropped = kept
            .iter()
            .any(|k| covers(k) && (near(k, SAME) || (rank(k) < rank(&g) && near(k, NEAR))));
        if !dropped {
            kept.push(g);
        }
    }
    // 残ったものどうしで、ほぼ同じ高さのもっと広い地面にほとんど入っているもの（幅いっぱいの帯の上の短いメニューバーなど）を省く
    let all = kept.clone();
    kept.retain(|g| {
        !all.iter().any(|k| {
            k.window == g.window
                && k.right - k.left > g.right - g.left
                && f64::from((k.top - g.top).abs()) <= SAME * scale
                && (k.right.min(g.right) - k.left.max(g.left)) * 2 >= g.right - g.left
        })
    });
    kept
}

#[cfg(test)]
mod tests {
    use super::{merge, Ground};

    fn ground(kind: &'static str, top: i32, left: i32, right: i32) -> Ground {
        Ground { window: 1, kind, name: String::new(), left, top, right, bottom: top + 40, offset: (left, top), open: vec![(left, right)] }
    }

    #[test]
    fn panels_right_under_a_named_band_are_dropped() {
        let got = merge(
            vec![ground("panel", 130, 0, 1000), ground("toolbar", 100, 0, 800), ground("panel", 400, 0, 1000)],
            1.0,
        );
        let kinds: Vec<_> = got.iter().map(|g| (g.kind, g.top)).collect();
        assert_eq!(kinds, vec![("toolbar", 100), ("panel", 400)]);
    }

    #[test]
    fn a_wide_bar_next_to_a_short_named_band_is_kept() {
        let got = merge(vec![ground("menubar", 106, 87, 250), ground("bar", 132, 88, 1057)], 1.0);
        assert_eq!(got.len(), 2);
        // 同じ高さなら、短いほうを省く
        let got = merge(vec![ground("menubar", 130, 87, 250), ground("bar", 132, 88, 1057)], 1.0);
        assert_eq!(got.iter().map(|g| g.kind).collect::<Vec<_>>(), vec!["bar"]);
    }

    #[test]
    fn a_bar_wins_over_the_panel_right_under_it() {
        // Windows 11 のメモ帳：短いメニューバーと同じ高さに幅いっぱいの帯、そのすぐ下に同じ幅のパネル
        let got = merge(vec![ground("panel", 449, 208, 1177), ground("menubar", 408, 208, 433), ground("bar", 408, 208, 1177)], 1.25);
        let kinds: Vec<_> = got.iter().map(|g| g.kind).collect();
        assert_eq!(kinds, vec!["bar"]);
    }

    #[test]
    fn same_height_keeps_the_widest_named_one() {
        let got = merge(vec![ground("field", 102, 200, 600), ground("toolbar", 100, 0, 800)], 1.0);
        assert_eq!(got.len(), 1);
        assert_eq!(got[0].kind, "toolbar");
    }

    /// 実機で、いま画面に見えている地面を出す（`cargo test prints_grounds -- --ignored --nocapture`）
    #[test]
    #[ignore]
    fn prints_grounds() {
        // 拡大率が 100% でない画面でも、ウィンドウの枠と部品の座標を同じ単位（物理ピクセル）でもらう（アプリは Tauri が同じ設定にしている）
        unsafe {
            use windows::Win32::UI::HiDpi::{SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2};
            let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        }
        let started = std::time::Instant::now();
        let found = super::find_grounds(0, &[], 1.0).expect("地面を探せない");
        println!("{} 個（{:.2} 秒）", found.len(), started.elapsed().as_secs_f64());
        for g in &found {
            println!("{:>10} 上 {:>5} 左 {:>5} 幅 {:>5} 見える {:?} {}", g.kind, g.top, g.left, g.right - g.left, g.open, g.name);
        }
    }
}
