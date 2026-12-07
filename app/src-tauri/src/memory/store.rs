//! 記録ファイルの形：記憶領域（`memory.md`）とシステム領域（`memory-system.json`）の中身と、読み書き。
//! 言葉の意味は `docs/memory.md`（記憶の設計）と `docs/glossary.md`。

use std::collections::BTreeMap;
use std::path::Path;

use serde::{Deserialize, Serialize};

// ---------------------------------------------------------------------------
// システム領域（AI には渡さない。「全部忘れる」でも残す）

/// ルールの設定値。`memory-system.json` の `settings` に書いておき、ファイルを直せば変えられる
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    /// 1件の文の長さの上限（文字）
    pub text_max: usize,
    /// 短期記憶をのぞく記憶の件数の上限。こえたら、眠っている記憶の薄いものから本当に消す
    pub total_max: usize,
    /// この件数をこえたら、AI に薄い記憶をまとめるよう頼む
    pub near_full: usize,
    /// 短期記憶の件数の上限
    pub short_max: usize,
    /// つながりの数の上限
    pub link_max: usize,
    /// 濃さがこれ以上の意味記憶は、印象にまとめる候補
    pub strong: f64,
    /// 必要予想にする点数（0〜1。低いほど残す側に倒れる）
    pub need_at: f64,
    /// 予想の答え合わせで、種類ごとの片寄りを動かす幅
    pub bias_step: f64,
    /// エピソード（出来事）がこの回数になったら、意味記憶（事実）にする
    pub episode_to_fact: u32,
    /// 一緒に使われたときに、重みが強くなる割合（0〜1）
    pub learn: f64,
    /// 重みが1日ごとに残る割合（0.97 なら、約 23 日で半分）
    pub link_keep_per_day: f64,
    /// これより弱いつながりは消す
    pub link_min: f64,
    /// recall で、つながりから思い出す思い出しやすさの下限（ふだん・控えめのとき）
    pub spread_min: f64,
    pub spread_min_calm: f64,
    /// これ以上の重みでつながったまとまりを、印象の候補として見る
    pub cluster_link: f64,
    /// まとまりの件数と強さ（中の重みの合計）が、これ以上なら印象の候補
    pub cluster_size: usize,
    pub cluster_strength: f64,
    /// 印象を変えてから、次に変えられるまでの日数（印象が変わる速さの上限）
    pub impression_min_days: i64,
    /// 何日以内の気分の様子を見るか、合わせて何回で「控えめ」にするか
    pub calm_days: i64,
    pub calm_at: f64,
    /// 記念日の何日前から伝えるか
    pub anniversary_days: i64,
    /// 期限を何日すぎた約束を、眠らせるか
    pub promise_keep_days: i64,
    /// 何分話しかけられなかったら、会話が終わったとみなして眠っている間の整理をするか
    pub conversation_gap_minutes: u64,
    /// バックアップを何日分残すか
    pub backup_keep: usize,
    /// recall が1回に返す件数の上限（濃いものから）
    pub recall_max: usize,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            text_max: 60,
            total_max: 150,
            near_full: 140,
            short_max: 30,
            link_max: 300,
            strong: 4.0,
            need_at: 0.5,
            bias_step: 0.05,
            episode_to_fact: 3,
            learn: 0.3,
            link_keep_per_day: 0.97,
            link_min: 0.05,
            spread_min: 0.3,
            spread_min_calm: 0.6,
            cluster_link: 0.5,
            cluster_size: 3,
            cluster_strength: 1.5,
            impression_min_days: 7,
            calm_days: 3,
            calm_at: 2.0,
            anniversary_days: 3,
            promise_keep_days: 14,
            conversation_gap_minutes: 30,
            backup_keep: 7,
            recall_max: 12,
        }
    }
}

/// 予想の答え合わせの記録（種類ごと）
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Grade {
    /// 当たった回数（必要予想がまた使われた・不要予想が使われないまま消えた）
    pub hits: u32,
    /// 外れた回数（不要予想がまた使われた・必要予想が一度も使われずに眠った）
    pub misses: u32,
    /// 予想の点数に足す片寄り（外れから学ぶ）
    pub bias: f64,
}

/// システム領域の中身
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct System {
    /// 記憶領域（memory.md）の形の版。形を変えたら上げて、読むときに移す
    pub version: u32,
    pub settings: Settings,
    /// いまの会話が始まった日時（"26-12-07 21:04"）。記憶の出どころに使う
    pub conversation: String,
    /// 最後に話しかけられた時刻（日本時間の秒）
    pub last_turn: u64,
    /// 最後に眠っている間の整理をした日（同じ日数を2回数えない）
    pub tidied: String,
    /// 約束の声かけをした記録（"26-12-07 p3"）。同じ日に2回言わない
    pub reminded: Vec<String>,
    /// 予想の答え合わせ（種類の key ごと）
    pub grades: BTreeMap<String, Grade>,
}

impl Default for System {
    fn default() -> Self {
        Self {
            version: 1,
            settings: Settings::default(),
            conversation: String::new(),
            last_turn: 0,
            tidied: String::new(),
            reminded: Vec::new(),
            grades: BTreeMap::new(),
        }
    }
}

// ---------------------------------------------------------------------------
// 記憶領域

/// 記憶の層
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Tier {
    /// 今の会話のメモ
    Short,
    /// いつ、何があったか
    Episode,
    /// 繰り返されて確かになった事実・好み
    Semantic,
    /// 意味記憶の強いまとまりから作るユーザー像
    Impression,
}

/// 記憶の種類。種類で層・持ち主・扱いが決まる（短期記憶にいるあいだは、送り先を表す）
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Impression,
    Core,
    User,
    Taste,
    Tool,
    Goal,
    Work,
    Promise,
    Milestone,
    Event,
    Mood,
    Nemu,
    Change,
}

/// 種類ごとの決まり
pub struct Spec {
    /// id の頭の文字
    pub letter: char,
    pub key: &'static str,
    pub title: &'static str,
    pub tier: Tier,
    /// エピソード記憶の持ち主（使う人か NEMU. か）
    pub nemu_owned: bool,
    pub max: usize,
    /// 使われないまま、この日数ごとに回数が1減る（None は薄れない）。0 になると眠る
    pub fade: Option<i64>,
    /// 容量の整理で自動では眠らせない・消さない
    pub protected: bool,
    /// 正確な記録：言いかえない（直すのは本人に確かめてから）
    pub exact: bool,
    /// いっぱいのとき：Some(頼むこと) は断って AI にまとめてもらう、None は薄いものから眠らせる
    pub full: Option<&'static str>,
}

impl Kind {
    pub const ALL: [Kind; 13] = [
        Kind::Impression,
        Kind::Core,
        Kind::User,
        Kind::Taste,
        Kind::Tool,
        Kind::Goal,
        Kind::Work,
        Kind::Promise,
        Kind::Milestone,
        Kind::Event,
        Kind::Mood,
        Kind::Nemu,
        Kind::Change,
    ];

    pub fn spec(self) -> Spec {
        use Tier::*;
        #[allow(clippy::too_many_arguments)]
        fn s(
            letter: char,
            key: &'static str,
            title: &'static str,
            tier: Tier,
            max: usize,
            fade: Option<i64>,
            protected: bool,
            full: Option<&'static str>,
        ) -> Spec {
            Spec {
                letter,
                key,
                title,
                tier,
                nemu_owned: false,
                max,
                fade,
                protected,
                exact: false,
                full,
            }
        }
        match self {
            Kind::Impression => s(
                'i',
                "impression",
                "印象",
                Impression,
                10,
                Some(90),
                false,
                Some("似た印象を replace で1つにまとめて"),
            ),
            Kind::Core => Spec {
                exact: true,
                ..s(
                    'c',
                    "core",
                    "名前・呼び方",
                    Semantic,
                    8,
                    None,
                    true,
                    Some("replace で古いものを直して"),
                )
            },
            Kind::User => s(
                'u',
                "user",
                "使う人のこと（事実・好み）",
                Semantic,
                60,
                Some(30),
                false,
                None,
            ),
            Kind::Taste => s(
                't',
                "taste",
                "NEMU. の振る舞いへの好き嫌い",
                Semantic,
                10,
                Some(60),
                false,
                Some("似たものを replace で1つにまとめて"),
            ),
            Kind::Tool => s(
                'a',
                "tool",
                "よく使うアプリ・道具",
                Semantic,
                15,
                Some(60),
                false,
                None,
            ),
            Kind::Goal => s(
                'g',
                "goal",
                "目標",
                Semantic,
                5,
                Some(90),
                true,
                Some("叶ったものは finish、やめたものは forget して"),
            ),
            Kind::Work => s(
                'w',
                "work",
                "進行中・途中の作業",
                Semantic,
                5,
                Some(14),
                true,
                Some("終わったものは finish で節目にして"),
            ),
            Kind::Promise => Spec {
                exact: true,
                ..s(
                    'p',
                    "promise",
                    "使う人との約束",
                    Episode,
                    10,
                    None,
                    true,
                    Some("果たした約束は finish して"),
                )
            },
            Kind::Milestone => Spec {
                exact: true,
                ..s(
                    'm',
                    "milestone",
                    "使う人の節目・記念日",
                    Episode,
                    30,
                    None,
                    true,
                    Some("似た節目を replace でまとめて"),
                )
            },
            Kind::Event => s(
                'e',
                "event",
                "使う人の出来事",
                Episode,
                30,
                Some(14),
                false,
                None,
            ),
            Kind::Mood => s(
                'k',
                "mood",
                "使う人の気分の様子",
                Episode,
                10,
                Some(2),
                false,
                None,
            ),
            Kind::Nemu => Spec {
                nemu_owned: true,
                ..s(
                    'n',
                    "nemu",
                    "NEMU. 自身の思い出",
                    Episode,
                    20,
                    Some(90),
                    false,
                    None,
                )
            },
            Kind::Change => Spec {
                nemu_owned: true,
                ..s(
                    'h',
                    "change",
                    "NEMU. から見た印象の移り変わり",
                    Episode,
                    20,
                    None,
                    false,
                    None,
                )
            },
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        Kind::ALL.into_iter().find(|k| k.spec().key == s.trim())
    }

    pub fn of_letter(c: char) -> Option<Self> {
        Kind::ALL.into_iter().find(|k| k.spec().letter == c)
    }
}

/// 出どころ
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Source {
    /// 使う人が言った
    Said,
    /// AI が会話から推測した
    Guessed,
    /// 使う人が設定画面で書いた・直した
    Wrote,
    /// NEMU. のプログラムが記録した（はじめて話した日など）
    Seen,
}

impl Source {
    pub fn label(self) -> &'static str {
        match self {
            Source::Said => "本人が言った",
            Source::Guessed => "推測",
            Source::Wrote => "本人が書いた",
            Source::Seen => "NEMU. の記録",
        }
    }

    fn of_label(s: &str) -> Option<Self> {
        [Source::Said, Source::Guessed, Source::Wrote, Source::Seen]
            .into_iter()
            .find(|x| x.label() == s)
    }

    /// 濃さに足す分
    pub fn bonus(self) -> f64 {
        match self {
            Source::Said | Source::Seen => 1.0,
            Source::Wrote => 2.0,
            Source::Guessed => 0.0,
        }
    }

    /// 本人が言った・書いた（確かめずに変えない）
    pub fn by_user(self) -> bool {
        matches!(self, Source::Said | Source::Wrote)
    }

    /// 書いた > 言った > 記録 > 推測 のうち、確かなほう
    pub fn surer(self, other: Source) -> Source {
        let rank = |s: Source| match s {
            Source::Guessed => 0,
            Source::Seen => 1,
            Source::Said => 2,
            Source::Wrote => 3,
        };
        if rank(other) > rank(self) {
            other
        } else {
            self
        }
    }
}

/// 記憶1件
#[derive(Debug, Clone, PartialEq)]
pub struct Note {
    pub id: u32,
    pub kind: Kind,
    /// 短期記憶にいる
    pub short: bool,
    /// 眠っている（忘れたふり。話には出さないが、聞かれたら探せる）
    pub dormant: bool,
    pub text: String,
    /// 思い出して言いかえる前の、最初の記録（言いかえても残す）
    pub origin: Option<String>,
    pub source: Source,
    /// 聞いた・使った回数
    pub count: u32,
    /// 最後に聞いた会話の始まり（"26-12-07 21:04"）。出どころ
    pub last: String,
    /// 約束の期限・節目の日付（"26-12-08"）
    pub day: Option<String>,
    /// 一緒に覚えた気持ち（うれしい・こまった など）
    pub feeling: Option<String>,
    /// 思い出すきっかけの言葉
    pub cues: Vec<String>,
    /// 必要予想（Some(true)）か不要予想（Some(false)）か。答え合わせに使う
    pub need: Option<bool>,
    /// 「覚えて」と言われた
    pub keep: bool,
    /// 途中のままの文脈（次の会話の短期記憶に持ち越す）
    pub carry: bool,
}

impl Note {
    pub fn date(&self) -> &str {
        self.last.get(..8).unwrap_or(&self.last)
    }

    pub fn label(&self) -> String {
        format!("{}{}", self.kind.spec().letter, self.id)
    }

    /// 正確な記録（種類か、数字をふくむ文）
    pub fn exact(&self) -> bool {
        self.kind.spec().exact
            || self
                .text
                .chars()
                .any(|c| c.is_ascii_digit() || ('０'..='９').contains(&c))
    }

    /// 確信度：本当かどうか。出どころと回数だけで決める（つながりや感情では変わらない）
    pub fn confidence(&self) -> &'static str {
        match self.source {
            Source::Wrote | Source::Seen => "確定",
            Source::Said if self.count >= 2 => "確定",
            Source::Said => "確か",
            Source::Guessed if self.count >= 2 => "確か",
            Source::Guessed => "仮",
        }
    }
}

/// つながり（id の小さいほうを先に）と、その重み（0〜1）
pub type Links = BTreeMap<(u32, u32), f64>;

pub fn pair(a: u32, b: u32) -> (u32, u32) {
    if a < b {
        (a, b)
    } else {
        (b, a)
    }
}

/// 時間帯（朝・昼・夕・夜・深夜）と曜日ごとに、話しかけられた回数
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Habit {
    pub bands: [u32; 5],
    pub days: [u32; 7],
}

pub const BANDS: [&str; 5] = ["朝", "昼", "夕", "夜", "深夜"];
pub const DAYS: [&str; 7] = ["月", "火", "水", "木", "金", "土", "日"];

pub fn band(hour: u64) -> usize {
    match hour {
        5..=9 => 0,
        10..=14 => 1,
        15..=18 => 2,
        19..=23 => 3,
        _ => 4,
    }
}

impl Habit {
    pub fn total(&self) -> u32 {
        self.bands.iter().sum()
    }

    /// よく話しかけてくる時間帯（全体の 2 割以上）。5 回より少ないうちは分からない
    pub fn usual_bands(&self) -> Vec<usize> {
        let total = self.total();
        if total < 5 {
            return Vec::new();
        }
        (0..5).filter(|&i| self.bands[i] * 5 >= total).collect()
    }

    pub fn summary(&self) -> Option<String> {
        let bands = self.usual_bands();
        if bands.is_empty() {
            return None;
        }
        let total: u32 = self.days.iter().sum();
        let days: Vec<&str> = (0..7)
            .filter(|&i| self.days[i] > 0 && self.days[i] * 4 >= total)
            .map(|i| DAYS[i])
            .collect();
        let bands: Vec<&str> = bands.into_iter().map(|i| BANDS[i]).collect();
        let mut out = format!("よく話しかけてくるのは {}", bands.join("・"));
        if !days.is_empty() && days.len() < 7 {
            out.push_str(&format!("、曜日は {}", days.join("・")));
        }
        Some(out)
    }
}

// ---------------------------------------------------------------------------
// 日付（日本時間で数える。チームも使う人も日本にいるため）

pub fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
        + 9 * 3600
}

/// 日本時間の秒 → (年, 月, 日)
pub fn ymd(secs: u64) -> (i64, i64, i64) {
    let days = (secs / 86400) as i64;
    // 1970-01-01 からの日数を、年月日にする（Howard Hinnant の方法）
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    (y, m, d)
}

/// 日本時間の秒 → "26-12-07"
pub fn date_of(secs: u64) -> String {
    let (y, m, d) = ymd(secs);
    format!("{:02}-{:02}-{:02}", y % 100, m, d)
}

/// 日本時間の秒 → "26-12-07 21:04"
pub fn clock_of(secs: u64) -> String {
    format!(
        "{} {:02}:{:02}",
        date_of(secs),
        secs % 86400 / 3600,
        secs % 3600 / 60
    )
}

/// "26-12-07" → その日の 0 時（日本時間の秒）
pub fn secs_of(date: &str) -> u64 {
    let mut parts = date
        .split('-')
        .map(|p| p.trim().parse::<i64>().unwrap_or(0));
    let (y, m, d) = (
        2000 + parts.next().unwrap_or(0),
        parts.next().unwrap_or(1),
        parts.next().unwrap_or(1),
    );
    let y2 = if m <= 2 { y - 1 } else { y };
    let era = y2.div_euclid(400);
    let yoe = y2 - era * 400;
    let mp = if m > 2 { m - 3 } else { m + 9 };
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    ((era * 146_097 + doe - 719_468) * 86400).max(0) as u64
}

pub fn days_between(from: &str, to: &str) -> i64 {
    (secs_of(to) as i64 - secs_of(from) as i64) / 86400
}

/// 月曜を 0 とした曜日
pub fn weekday(secs: u64) -> usize {
    ((secs / 86400 + 3) % 7) as usize
}

/// AI が書いた日付を "26-12-08" にそろえる（今日・明日・あさって・12-08・2026-12-08・26/12/08）
pub fn normalize_day(text: &str, now: u64) -> Option<String> {
    let t = text.trim();
    let after = |n: u64| Some(date_of(now + n * 86400));
    match t {
        "今日" => return after(0),
        "明日" => return after(1),
        "あさって" | "明後日" => return after(2),
        _ => {}
    }
    let nums: Vec<i64> = t
        .split(['-', '/', '.'])
        .filter_map(|p| p.trim().parse().ok())
        .collect();
    let (y, m, d) = match nums.as_slice() {
        [m, d] => {
            let (y, cm, cd) = ymd(now);
            // 過ぎた日付なら来年
            if (*m, *d) < (cm, cd) {
                (y + 1, *m, *d)
            } else {
                (y, *m, *d)
            }
        }
        [y, m, d] => (if *y < 100 { 2000 + y } else { *y }, *m, *d),
        _ => return None,
    };
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) {
        return None;
    }
    Some(format!("{:02}-{:02}-{:02}", y % 100, m, d))
}

// ---------------------------------------------------------------------------
// memory.md の読み書き

/// 記憶の読み方（memory.md・recall・いつも渡す記憶の先頭）。用語の意味は docs/memory.md と同じ
pub const LEGEND: &str = "読み方: 1行1件「- [id] 文（項目・項目…）」。id の頭の文字が種類。\
出どころ＝本人が言った/本人が書いた/推測/NEMU. の記録。\
確信度＝本当かどうか（仮＝一度だけの推測なので言い切らずに確かめる、確か、確定＝本人が言った・何度も確かめた）。\
濃さ＝残りやすさ（回数・出どころ・気持ち・つながりから計算した数）。\
重み＝つながり1本の強さ（0〜1）。眠っている＝忘れたふり（聞かれたときだけ話す）。\n";

/// "u12" や "[u12]" → 12
pub fn id_of(s: &str) -> Option<u32> {
    let s = s.trim().trim_start_matches('[').trim_end_matches(']');
    let mut chars = s.chars();
    Kind::of_letter(chars.next()?)?;
    chars.as_str().parse().ok()
}

/// memory.md の中身
pub struct Parsed {
    pub notes: Vec<Note>,
    pub links: Links,
    pub habit: Habit,
}

/// memory.md を読む。読めない行は捨てる
pub fn parse(text: &str) -> Parsed {
    #[derive(PartialEq)]
    enum At {
        Notes,
        Short,
        Links,
        Habit,
    }
    let mut out = Parsed {
        notes: Vec::new(),
        links: Links::new(),
        habit: Habit::default(),
    };
    let mut at = At::Notes;
    for line in text.lines().map(str::trim) {
        if let Some(h) = line.strip_prefix("## ") {
            at = if h.starts_with("短期記憶") {
                At::Short
            } else if h.starts_with("つながり") {
                At::Links
            } else if h.starts_with("話しかけてくる時間") {
                At::Habit
            } else {
                At::Notes
            };
            continue;
        }
        let Some(body) = line.strip_prefix("- ") else {
            continue;
        };
        match at {
            At::Links => {
                // "- u3 ⇄ u5 重み 0.62（強い）"
                let parts: Vec<&str> = body.split_whitespace().collect();
                if let [a, "⇄", b, "重み", w, ..] = parts.as_slice() {
                    let w = w.split('（').next().unwrap_or("");
                    if let (Some(a), Some(b), Ok(w)) = (id_of(a), id_of(b), w.parse::<f64>()) {
                        out.links.insert(pair(a, b), w.clamp(0.0, 1.0));
                    }
                }
            }
            At::Habit => {
                let Some((name, rest)) = body.split_once(": ") else {
                    continue;
                };
                for item in rest.split('・') {
                    let Some((k, v)) = item.split_once(' ') else {
                        continue;
                    };
                    let v = v.trim().parse().unwrap_or(0);
                    if name == "時間帯" {
                        if let Some(i) = BANDS.iter().position(|b| *b == k) {
                            out.habit.bands[i] = v;
                        }
                    } else if let Some(i) = DAYS.iter().position(|d| *d == k) {
                        out.habit.days[i] = v;
                    }
                }
            }
            _ => {
                if let Some(note) = parse_note(body, at == At::Short) {
                    out.notes.push(note);
                }
            }
        }
    }
    let ids: Vec<u32> = out.notes.iter().map(|n| n.id).collect();
    out.links
        .retain(|&(a, b), _| ids.contains(&a) && ids.contains(&b));
    out
}

/// 「[u3] 文（出どころ・回数・…）」を読む
fn parse_note(body: &str, short: bool) -> Option<Note> {
    let (label, rest) = body.split_once(' ')?;
    let id = id_of(label)?;
    let kind = Kind::of_letter(label.trim_start_matches('[').chars().next()?)?;
    let open = rest.find('（')?;
    let text = rest[..open].trim().to_string();
    let attrs = rest[open + '（'.len_utf8()..]
        .trim_end()
        .strip_suffix('）')?;
    let mut note = Note {
        id,
        kind,
        short,
        dormant: false,
        text,
        origin: None,
        source: Source::Guessed,
        count: 1,
        last: String::new(),
        day: None,
        feeling: None,
        cues: Vec::new(),
        need: None,
        keep: false,
        carry: false,
    };
    for a in attrs.split('・') {
        if let Some(s) = Source::of_label(a) {
            note.source = s;
        } else if let Some(n) = a.strip_suffix('回').and_then(|n| n.parse().ok()) {
            note.count = n;
        } else if let Some(d) = a.strip_prefix("期限 ").or(a.strip_prefix("日付 ")) {
            note.day = Some(d.to_string());
        } else if let Some(c) = a.strip_suffix(" の会話") {
            note.last = c.to_string();
        } else if let Some(f) = a.strip_prefix("気持ち ") {
            note.feeling = Some(f.to_string());
        } else if let Some(c) = a.strip_prefix("きっかけ ") {
            note.cues = c
                .split('/')
                .map(str::to_string)
                .filter(|c| !c.is_empty())
                .collect();
        } else if let Some(o) = a
            .strip_prefix("元の記録「")
            .and_then(|o| o.strip_suffix('」'))
        {
            note.origin = Some(o.to_string());
        } else {
            match a {
                "眠っている" => note.dormant = true,
                "必要予想" => note.need = Some(true),
                "不要予想" => note.need = Some(false),
                "覚えてと言われた" => note.keep = true,
                "途中" => note.carry = true,
                _ => {}
            }
        }
    }
    if note.text.is_empty() || note.last.len() < 8 {
        return None;
    }
    Some(note)
}

/// 前の形（同じフォルダの memory.json、#142〜#165）を読む。出どころは分からないので「推測」にする
pub fn migrate(file: &Path, max: usize) -> Vec<Note> {
    #[derive(Deserialize)]
    struct Old {
        text: String,
        at: u64,
    }
    #[derive(Deserialize, Default)]
    struct OldData {
        #[serde(default)]
        user: Vec<Old>,
        #[serde(default)]
        recent: Vec<Old>,
    }
    let Some(json) = file.parent().map(|d| d.join("memory.json")) else {
        return Vec::new();
    };
    let Some(data) = std::fs::read_to_string(&json)
        .ok()
        .and_then(|s| serde_json::from_str::<OldData>(&s).ok())
    else {
        return Vec::new();
    };
    let olds = data
        .user
        .into_iter()
        .map(|o| (Kind::User, o))
        .chain(data.recent.into_iter().map(|o| (Kind::Event, o)));
    olds.filter_map(|(kind, o)| check(&o.text, max).ok().map(|t| (kind, t, o.at)))
        .enumerate()
        .map(|(i, (kind, text, at))| Note {
            id: i as u32 + 1,
            kind,
            short: false,
            dormant: false,
            text,
            origin: None,
            source: Source::Guessed,
            count: 1,
            last: clock_of(at + 9 * 3600),
            day: None,
            feeling: None,
            cues: Vec::new(),
            need: None,
            keep: false,
            carry: false,
        })
        .collect()
}

/// 1行にして、記録ファイルの区切りに使う文字（（）・「」/）を使わない形にする
pub fn clean(text: &str) -> String {
    text.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .replace(['（', '）', '(', ')'], " ")
        .replace('・', "、")
        .replace(['「', '」', '/'], " ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// 覚えてよい文か確かめて、整えた文を返す。だめなら、そのわけ。ほかのどのルールよりも先に通す
pub fn check(text: &str, max: usize) -> Result<String, String> {
    let text = clean(text);
    if text.is_empty() {
        return Err("覚えることが空っぽ".into());
    }
    if text.chars().count() > max {
        return Err(format!(
            "長すぎる（{max} 文字まで）。1つのことを短い文にして"
        ));
    }
    if let Some(why) = sensitive(&text) {
        return Err(format!(
            "{why}は覚えない決まり。使う人には「それは覚えないでおくね」と伝えて"
        ));
    }
    Ok(text)
}

/// 覚えてはいけないもの（機微な内容）が入っていたら、その種類（docs/memory.md「覚えないもの」）
pub fn sensitive(text: &str) -> Option<&'static str> {
    let lower = text.to_lowercase();
    const WORDS: &[(&str, &str)] = &[
        ("パスワード", "パスワード"),
        ("password", "パスワード"),
        ("暗証", "暗証番号"),
        ("pin", "暗証番号"),
        ("api key", "API キー"),
        ("apiキー", "API キー"),
        ("トークン", "トークン"),
        ("クレジット", "カードの番号"),
        ("カード番号", "カードの番号"),
        ("口座", "口座の番号"),
        ("住所", "住所"),
        ("マイナンバー", "マイナンバー"),
        ("病気", "体や心の病気"),
        ("病院", "体や心の病気"),
        ("通院", "体や心の病気"),
        ("持病", "体や心の病気"),
        ("診断", "体や心の病気"),
        ("症状", "体や心の病気"),
        ("薬を", "体や心の病気"),
        ("うつ病", "体や心の病気"),
        ("障害", "体や心の病気"),
        ("妊娠", "体のこと"),
        ("借金", "お金の事情"),
        ("年収", "お金の事情"),
        ("給料", "お金の事情"),
        ("宗教", "信じているもの"),
        ("支持政党", "信じているもの"),
    ];
    if let Some((_, kind)) = WORDS.iter().find(|(w, _)| lower.contains(w)) {
        return Some(kind);
    }
    if text.contains('@') && text.contains('.') {
        return Some("メールアドレス");
    }
    if text.contains('〒') || text.contains("丁目") || text.contains("番地") {
        return Some("住所");
    }
    // 数字が 7 個以上続く（電話番号・カード番号・郵便番号など。ハイフンや空白をはさんでも数える）
    let mut run = 0;
    for c in text.chars() {
        if c.is_ascii_digit() || ('０'..='９').contains(&c) {
            run += 1;
            if run >= 7 {
                return Some("電話番号やカードの番号のような数字");
            }
        } else if !matches!(c, '-' | '－' | ' ' | 'ー') {
            run = 0;
        }
    }
    None
}
