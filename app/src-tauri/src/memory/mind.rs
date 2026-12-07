//! 記憶のはたらき：覚える・思い出す・つなぐ・眠っている間に整理する。
//! ルールどうしは、記憶（ノード）の濃さと、つながり（リンク）の重みを通して影響し合う。関係図は `docs/memory.md`。
//! 数字はすべてここで計算し、AI には結果（濃さ・確信度・重み・NEMU. のメモ）だけを見せる。

use std::collections::{BTreeSet, HashMap};
use std::path::PathBuf;

use super::store::*;

/// 疲れ・焦りなど、控えめにするきっかけになる気持ち
const HEAVY_FEELINGS: [&str; 8] = [
    "こまった",
    "かなしい",
    "いらいら",
    "つかれた",
    "あせった",
    "不安",
    "つらい",
    "しんどい",
];

pub struct Memory {
    pub file: PathBuf,
    pub sys_file: PathBuf,
    pub sys: System,
    pub notes: Vec<Note>,
    pub links: Links,
    pub habit: Habit,
    /// この会話の中で使われた記憶（つながりを強くする）
    pub active: Vec<u32>,
    /// 次に話しかけられたとき、AI に伝えるメモ
    pub hints: Vec<String>,
}

/// remember の引数
#[derive(Default)]
pub struct Remember {
    pub kind: Option<Kind>,
    pub source: Option<Source>,
    pub text: String,
    pub replace: String,
    pub checked: bool,
    pub day: String,
    pub about: Vec<String>,
    pub cues: Vec<String>,
    pub feeling: String,
    pub keep: bool,
    pub carry: bool,
}

impl Memory {
    pub fn load(file: PathBuf) -> Self {
        let sys_file = file.with_file_name("memory-system.json");
        let sys: System = std::fs::read_to_string(&sys_file)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();
        let mut parsed = match std::fs::read_to_string(&file) {
            Ok(text) => parse(&text),
            // 前の形（memory.json）があれば、読んで移す
            Err(_) => Parsed {
                notes: migrate(&file, sys.settings.text_max),
                links: Links::new(),
                habit: Habit::default(),
            },
        };
        // 記憶領域が壊れていたら（中身があるのに1件も読めない）、いちばん新しいバックアップから戻す
        let broken = parsed.notes.is_empty()
            && std::fs::metadata(&file).is_ok_and(|m| m.len() > LEGEND.len() as u64 + 64);
        if broken {
            if let Some(text) = backups(&file)
                .first()
                .and_then(|name| std::fs::read_to_string(backup_dir(&file).join(name)).ok())
            {
                parsed = parse(&text);
            }
        }
        let memory = Self {
            file,
            sys_file,
            sys,
            notes: parsed.notes,
            links: parsed.links,
            habit: parsed.habit,
            active: Vec::new(),
            hints: Vec::new(),
        };
        memory.save();
        memory
    }

    pub fn set(&self) -> &Settings {
        &self.sys.settings
    }

    pub fn save(&self) {
        if let Some(dir) = self.file.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let _ = std::fs::write(&self.file, self.render());
        if let Ok(text) = serde_json::to_string_pretty(&self.sys) {
            let _ = std::fs::write(&self.sys_file, text);
        }
    }

    fn next_id(&self) -> u32 {
        self.notes.iter().map(|n| n.id).max().unwrap_or(0) + 1
    }

    pub fn index(&self, id: u32) -> Option<usize> {
        self.notes.iter().position(|n| n.id == id)
    }

    fn conversation(&self) -> String {
        if self.sys.conversation.is_empty() {
            clock_of(now())
        } else {
            self.sys.conversation.clone()
        }
    }

    pub fn new_note(&self, kind: Kind, source: Source, text: String) -> Note {
        Note {
            id: self.next_id(),
            kind,
            short: false,
            dormant: false,
            text,
            origin: None,
            source,
            count: 1,
            last: self.conversation(),
            day: None,
            feeling: None,
            cues: Vec::new(),
            need: None,
            keep: false,
            carry: false,
        }
    }

    // ---- 数字：濃さ（記憶1件）・重み（つながり1本）・強さ（まとまり）

    pub fn neighbors(&self, id: u32) -> Vec<(u32, f64)> {
        let mut out: Vec<(u32, f64)> = self
            .links
            .iter()
            .filter_map(|(&(a, b), &w)| match (a == id, b == id) {
                (true, _) => Some((b, w)),
                (_, true) => Some((a, w)),
                _ => None,
            })
            .collect();
        out.sort_by(|x, y| y.1.total_cmp(&x.1));
        out
    }

    /// つながりをふくまない濃さ：回数＋出どころ＋気持ち
    fn base(&self, n: &Note) -> f64 {
        n.count as f64 + n.source.bonus() + if n.feeling.is_some() { 1.0 } else { 0.0 }
    }

    /// 濃さ：記憶1件の残りやすさ。回数＋出どころ＋気持ちに、つながった記憶の濃さを重みに応じて足す。
    /// 印象は、もとになった意味記憶のまとまりから濃さをそのままもらう
    pub fn strength(&self, n: &Note) -> f64 {
        let share = if n.kind == Kind::Impression {
            1.0
        } else {
            0.25
        };
        let from_links: f64 = self
            .neighbors(n.id)
            .into_iter()
            .filter_map(|(id, w)| self.index(id).map(|i| w * self.base(&self.notes[i])))
            .sum();
        self.base(n) + share * from_links
    }

    /// 確信度：本当かどうか。出どころと回数で決まる（`Note::confidence`）。
    /// 印象は NEMU. の見方なので、もとになった意味記憶に「仮」があれば仮、なければ確か。本人が書いたら確定
    pub fn confidence(&self, n: &Note) -> &'static str {
        if n.kind != Kind::Impression || n.source == Source::Wrote {
            return n.confidence();
        }
        let link = self.set().cluster_link;
        let shaky = self.neighbors(n.id).iter().any(|&(o, w)| {
            w >= link
                && self.index(o).is_some_and(|j| {
                    let base = &self.notes[j];
                    !base.short
                        && base.kind.spec().tier == Tier::Semantic
                        && base.confidence() == "仮"
                })
        });
        if shaky {
            "仮"
        } else {
            "確か"
        }
    }

    /// 気分の様子（疲れ・焦りなど）や重い気持ちが続いているか。続いていたら、NEMU. は控えめにする
    pub fn calm(&self, now: u64) -> bool {
        let today = date_of(now);
        let recent =
            |n: &&Note| !n.dormant && days_between(n.date(), &today) <= self.set().calm_days;
        let moods: f64 = self
            .notes
            .iter()
            .filter(recent)
            .filter(|n| n.kind == Kind::Mood)
            .map(|n| n.count as f64)
            .sum();
        let feelings = self
            .notes
            .iter()
            .filter(recent)
            .filter(|n| {
                n.kind != Kind::Mood
                    && n.feeling
                        .as_deref()
                        .is_some_and(|f| HEAVY_FEELINGS.iter().any(|h| f.contains(h)))
            })
            .count() as f64;
        moods + feelings * 0.5 >= self.set().calm_at
    }

    /// 重みを強くする（一緒に使われた）。上限をこえたら、いちばん弱いつながりから消す
    pub fn link(&mut self, a: u32, b: u32, amount: f64) {
        if a == b {
            return;
        }
        let w = self.links.entry(pair(a, b)).or_insert(0.0);
        *w = (*w + amount * (1.0 - *w)).min(1.0);
        while self.links.len() > self.set().link_max {
            let weakest = self
                .links
                .iter()
                .min_by(|x, y| x.1.total_cmp(y.1))
                .map(|(k, _)| *k);
            match weakest {
                Some(k) => self.links.remove(&k),
                None => break,
            };
        }
    }

    /// 本当に消す（forget・容量の整理）
    pub fn remove(&mut self, i: usize) -> Note {
        let note = self.notes.remove(i);
        self.links.retain(|&(a, b), _| a != note.id && b != note.id);
        self.active.retain(|&a| a != note.id);
        note
    }

    /// 使われた：この会話で一緒に使われた記憶とつながる。眠っていたら起こす（予想の答え合わせもする）
    fn use_note(&mut self, id: u32) {
        self.active.retain(|&a| a != id);
        self.active.push(id);
        let Some(i) = self.index(id) else { return };
        let (kind, need, dormant, count) = {
            let n = &self.notes[i];
            (n.kind, n.need, n.dormant, n.count)
        };
        if dormant {
            self.notes[i].dormant = false;
            if need == Some(false) {
                // 不要予想が外れた：次からこの種類は残す側に倒す
                self.grade(kind, false, 1.0);
                self.notes[i].need = Some(true);
            }
        } else if need == Some(true) && count == 1 && !self.notes[i].short {
            // 必要予想が当たった（下の層に送ってから、はじめてまた使われた）
            self.grade(kind, true, 0.0);
        }
    }

    /// 予想の答え合わせ：当たり・外れを数え、外れたら片寄りを動かす（direction：+1 は残す側、-1 は手放す側）
    fn grade(&mut self, kind: Kind, hit: bool, direction: f64) {
        let step = self.set().bias_step;
        let g = self
            .sys
            .grades
            .entry(kind.spec().key.to_string())
            .or_default();
        if hit {
            g.hits += 1;
        } else {
            g.misses += 1;
            g.bias = (g.bias + step * direction).clamp(-0.2, 0.4);
        }
    }

    // ---- 短期記憶の必要予想・不要予想

    /// 会話が終わったら必ず下の層へ送るもの：覚えてと言われた・約束・続きの作業・目標・好き嫌い・節目・名前・強い気分
    fn must_keep(&self, n: &Note) -> bool {
        n.keep
            || matches!(
                n.kind,
                Kind::Core
                    | Kind::Promise
                    | Kind::Work
                    | Kind::Goal
                    | Kind::Taste
                    | Kind::Milestone
            )
            || (n.kind == Kind::Mood && (n.count >= 2 || n.source == Source::Said))
    }

    /// また使われそうか（必要予想なら true）。迷ったら残す側に倒す。種類ごとの片寄りは、答え合わせで育つ
    pub fn predict(&self, n: &Note) -> bool {
        if self.must_keep(n) {
            return true;
        }
        let linked = self.neighbors(n.id).iter().any(|&(o, w)| {
            w >= self.set().spread_min && self.index(o).is_some_and(|j| !self.notes[j].short)
        });
        let mut score = 0.5
            + self
                .sys
                .grades
                .get(n.kind.spec().key)
                .map(|g| g.bias)
                .unwrap_or(0.0);
        if n.source.by_user() {
            score += 0.3;
        }
        if n.feeling.is_some() {
            score += 0.3;
        }
        score += 0.2 * (n.count.saturating_sub(1)) as f64;
        if !n.cues.is_empty() {
            score += 0.1;
        }
        if linked {
            score += 0.3;
        }
        // 一度だけの推測で、きっかけもつながりも気持ちもないものだけ、不要予想に寄せる
        if n.source == Source::Guessed
            && n.count == 1
            && n.cues.is_empty()
            && !linked
            && n.feeling.is_none()
        {
            score -= 0.2;
        }
        score >= self.set().need_at
    }

    // ---- 話しかけられたとき・返事が終わったとき（会話中は軽い処理だけ）

    /// 話しかけられたら呼ぶ。間があいていたら眠っている間の整理をして新しい会話にし、時間帯のくせを数える。
    /// AI に渡す前置き（いまの日時・様子・きっかけで思い出したこと・NEMU. のメモ）を返す
    pub fn begin_turn(&mut self, now: u64, said: &str) -> String {
        let gap = self.set().conversation_gap_minutes * 60;
        if self.sys.conversation.is_empty() || now.saturating_sub(self.sys.last_turn) > gap {
            self.sleep(now);
            self.sys.conversation = clock_of(now);
        }
        // はじめて話した日を、節目として残す
        if self.habit.total() == 0
            && !self
                .notes
                .iter()
                .any(|n| n.kind == Kind::Milestone && n.text == "はじめて話した日")
        {
            // 前の形（memory.json）から引っ越した記憶があれば、そのいちばん古い日にする
            let today = date_of(now);
            let first = self
                .notes
                .iter()
                .map(|n| n.date().to_string())
                .min()
                .filter(|day| *day < today)
                .unwrap_or(today);
            let mut note = self.new_note(Kind::Milestone, Source::Seen, "はじめて話した日".into());
            note.day = Some(first);
            self.notes.push(note);
        }
        self.sys.last_turn = now;
        self.habit.bands[band(now % 86400 / 3600)] += 1;
        self.habit.days[weekday(now)] += 1;

        let mut head = format!(
            "（いま {}({}) {:02}:{:02}",
            &date_of(now)[3..],
            DAYS[weekday(now)],
            now % 86400 / 3600,
            now % 3600 / 60
        );
        if self.calm(now) {
            head.push_str("。疲れや焦りが続いているみたいなので、控えめに");
        }
        head.push('）');
        // 思い出すきっかけ：使う人の言葉にきっかけの言葉があれば、その記憶を先に渡す（いつも渡している分はのぞく）
        let cued: Vec<u32> = self
            .notes
            .iter()
            .filter(|n| !n.dormant && !n.short && !self.always_has(n, now))
            .filter(|n| n.cues.iter().any(|c| said.contains(c.as_str())))
            .map(|n| n.id)
            .take(3)
            .collect();
        if !cued.is_empty() {
            head.push_str("\n（きっかけで思い出したこと：");
            for id in cued {
                if let Some(i) = self.index(id) {
                    head.push_str(
                        self.line(&self.notes[i], false)
                            .trim_end()
                            .trim_start_matches("- "),
                    );
                    head.push(' ');
                }
                self.use_note(id);
            }
            head.push('）');
        }
        for hint in std::mem::take(&mut self.hints) {
            head.push_str(&format!("\n（NEMU. のメモ：{hint}）"));
        }
        self.save();
        head
    }

    /// 返事が終わったら呼ぶ。この会話で一緒に使われた記憶どうしの重みを強くし、短期記憶の予想を付け直す
    pub fn end_turn(&mut self) {
        let active: Vec<u32> = self.active.iter().rev().take(6).copied().collect();
        let learn = self.set().learn;
        for (i, &a) in active.iter().enumerate() {
            for &b in &active[i + 1..] {
                self.link(a, b, learn);
            }
        }
        for i in 0..self.notes.len() {
            if self.notes[i].short {
                self.notes[i].need = Some(self.predict(&self.notes[i]));
            }
        }
        self.save();
    }

    // ---- 眠っている間の整理（会話が終わったとき・休んでいるとき・閉じるとき）

    /// 重い処理はここにまとめる：短期記憶を下の層へ送る（昇格）、出来事を事実にする、印象の候補を探す、
    /// 使われない記憶とつながりを薄くする、容量を整える、バックアップを取る
    pub fn sleep(&mut self, now: u64) {
        self.end_turn();
        // 1. 短期記憶：必要予想は下の層へ。不要予想も消さず、眠った記憶として下の層に置く。途中の文脈は1回だけ持ち越す
        let shorts: Vec<u32> = self
            .notes
            .iter()
            .filter(|n| n.short)
            .map(|n| n.id)
            .collect();
        for id in shorts {
            let Some(i) = self.index(id) else { continue };
            if self.notes[i].carry {
                self.notes[i].carry = false;
                continue;
            }
            let need = self.predict(&self.notes[i]);
            self.notes[i].need = Some(need);
            self.consolidate(i, !need);
        }
        // 2. 何度もあった出来事は、事実（意味記憶）にする
        let repeated: Vec<u32> = self
            .notes
            .iter()
            .filter(|n| {
                !n.short
                    && !n.dormant
                    && n.kind == Kind::Event
                    && n.count >= self.set().episode_to_fact
            })
            .map(|n| n.id)
            .collect();
        for id in repeated {
            if let Some(i) = self.index(id) {
                self.notes[i].kind = Kind::User;
                let (label, text) = (self.notes[i].label(), self.notes[i].text.clone());
                self.hints.push(format!(
                    "「{text}」は何度もあったので、事実 [{label}] にした。「よく〜する」の形に replace={label} で言いかえて"
                ));
            }
        }
        self.active.clear();
        self.fade(now);
        self.find_clusters();
        self.backup(now);
        self.save();
    }

    /// 短期記憶の1件を下の層へ送る。同じ文がすでにあれば、まとめて回数を足す
    fn consolidate(&mut self, i: usize, dormant: bool) {
        let n = self.notes[i].clone();
        if let Some(j) = self
            .notes
            .iter()
            .position(|o| !o.short && o.kind == n.kind && o.text == n.text)
        {
            let old_id = self.notes[j].id;
            self.notes[j].count += n.count;
            self.notes[j].source = self.notes[j].source.surer(n.source);
            self.notes[j].last = n.last.clone();
            for c in &n.cues {
                if !self.notes[j].cues.contains(c) {
                    self.notes[j].cues.push(c.clone());
                }
            }
            for (other, w) in self.neighbors(n.id) {
                self.link(old_id, other, w);
            }
            self.remove(i);
            self.use_note(old_id);
            self.active.clear();
            return;
        }
        self.notes[i].short = false;
        self.notes[i].dormant = dormant;
        self.make_room(n.kind, n.id);
    }

    /// 種類の上限をこえていたら、薄いものから眠らせる
    fn make_room(&mut self, kind: Kind, keep: u32) {
        let max = kind.spec().max;
        while self
            .notes
            .iter()
            .filter(|n| !n.short && !n.dormant && n.kind == kind)
            .count()
            > max
        {
            let Some(i) = self.weakest(
                |n| !n.short && !n.dormant && n.kind == kind && n.id != keep,
                true,
            ) else {
                break;
            };
            self.notes[i].dormant = true;
        }
    }

    /// 残す強さ：濃さと、つながりの重みの合計。小さいほど先に眠る・消える
    fn keep_score(&self, n: &Note) -> f64 {
        let links: f64 = self.neighbors(n.id).iter().map(|x| x.1).sum();
        self.strength(n) + links
    }

    /// 手放す候補（残す強さがいちばん小さく、古いもの）。
    /// 守るもの（節目・約束・名前・目標・作業、本人が書いたもの、確定、覚えてと言われたもの）は、any でなければ選ばない
    fn weakest(&self, filter: impl Fn(&Note) -> bool, any: bool) -> Option<usize> {
        (0..self.notes.len())
            .filter(|&i| filter(&self.notes[i]))
            .filter(|&i| {
                let n = &self.notes[i];
                any || !(n.kind.spec().protected
                    || n.source == Source::Wrote
                    || n.keep
                    || self.confidence(n) == "確定")
            })
            .min_by(|&a, &b| {
                let (x, y) = (&self.notes[a], &self.notes[b]);
                self.keep_score(x)
                    .total_cmp(&self.keep_score(y))
                    .then(x.last.cmp(&y.last))
            })
    }

    /// 使われない記憶とつながりを薄くし、容量を整える
    pub fn fade(&mut self, now: u64) {
        let today = date_of(now);
        // つながり：前に整理した日からの日数ぶん、重みを弱める
        let days = if self.sys.tidied.is_empty() {
            0
        } else {
            days_between(&self.sys.tidied, &today).max(0)
        };
        if days > 0 {
            let keep = self.set().link_keep_per_day.powi(days as i32);
            let min = self.set().link_min;
            self.links.retain(|_, w| {
                *w *= keep;
                *w >= min
            });
        }
        self.sys.tidied = today.clone();
        // 記憶：使われないまま fade 日（気持ち付きは2倍）たつごとに回数が1減り、0 になったら眠る（消さない）
        let promise_days = self.set().promise_keep_days;
        let mut slept = Vec::new();
        for n in self.notes.iter_mut().filter(|n| !n.short && !n.dormant) {
            if n.kind == Kind::Promise {
                if n.day
                    .as_deref()
                    .is_some_and(|d| days_between(d, &today) > promise_days)
                {
                    n.dormant = true;
                }
                continue;
            }
            let Some(span) = n.kind.spec().fade else {
                continue;
            };
            if n.source == Source::Wrote || n.keep {
                continue;
            }
            let span = if n.feeling.is_some() { span * 2 } else { span };
            let steps = (days_between(n.date(), &today).max(0) / span) as u32;
            if steps == 0 {
                continue;
            }
            if n.count <= steps {
                // 必要予想だったのに、一度も使われずに眠った：予想が外れた
                if n.need == Some(true) && n.count == 1 {
                    slept.push(n.kind);
                }
                n.count = 1;
                n.dormant = true;
                continue;
            }
            n.count -= steps;
            let date = date_of(secs_of(n.date()) + (steps as i64 * span) as u64 * 86400);
            n.last = format!("{date}{}", n.last.get(8..).unwrap_or(""));
        }
        for kind in slept {
            self.grade(kind, false, -0.5);
        }
        // 容量：短期記憶をのぞいて total_max 件まで。眠っている記憶の薄いものから本当に消し、それでも多ければ薄い記憶を消す
        while self.notes.iter().filter(|n| !n.short).count() > self.set().total_max {
            let victim = self
                .weakest(|n| !n.short && n.dormant, true)
                .or_else(|| self.weakest(|n| !n.short, false));
            let Some(i) = victim else { break };
            let gone = self.remove(i);
            if gone.need == Some(false) {
                // 不要予想が、使われないまま消えた：予想が当たった
                self.grade(gone.kind, true, 0.0);
            }
        }
        while self.notes.iter().filter(|n| n.short).count() > self.set().short_max {
            let Some(i) = self.weakest(|n| n.short && !n.keep, true) else {
                break;
            };
            self.remove(i);
        }
        let from = date_of(now.saturating_sub(7 * 86400));
        self.sys
            .reminded
            .retain(|r| r.get(..8).is_some_and(|d| d >= from.as_str()));
    }

    /// 強くつながった意味記憶のまとまり（強さ＝中の重みの合計）や、とても濃い意味記憶があって、
    /// まだ印象になっていなければ、AI に印象を作るよう伝える
    fn find_clusters(&mut self) {
        let set = self.set().clone();
        let ids: Vec<u32> = self
            .notes
            .iter()
            .filter(|n| {
                !n.short
                    && !n.dormant
                    && n.kind.spec().tier == Tier::Semantic
                    && n.kind != Kind::Core
            })
            .map(|n| n.id)
            .collect();
        let has_impression = |m: &Memory, id: u32| {
            m.neighbors(id).iter().any(|&(o, _)| {
                m.index(o)
                    .is_some_and(|j| m.notes[j].kind == Kind::Impression)
            })
        };
        let mut seen = BTreeSet::new();
        for &start in &ids {
            if !seen.insert(start) {
                continue;
            }
            let mut group = vec![start];
            let mut strength = 0.0;
            let mut k = 0;
            while k < group.len() {
                for (o, w) in self.neighbors(group[k]) {
                    if w >= set.cluster_link && ids.contains(&o) {
                        if seen.insert(o) {
                            group.push(o);
                        }
                        strength += w / 2.0;
                    }
                }
                k += 1;
            }
            let cluster = group.len() >= set.cluster_size && strength >= set.cluster_strength;
            let single = group.len() == 1
                && self
                    .index(start)
                    .is_some_and(|i| self.strength(&self.notes[i]) >= set.strong);
            if (cluster || single) && !group.iter().any(|&id| has_impression(self, id)) {
                let labels: Vec<String> = group
                    .iter()
                    .filter_map(|&id| self.index(id).map(|i| self.notes[i].label()))
                    .collect();
                let hint = format!(
                    "{} が強く結びついている。recall で読んで、NEMU. から見た印象を1つ kind=impression・about={} で書いて",
                    labels.join("・"),
                    labels.join(",")
                );
                if !self.hints.contains(&hint) {
                    self.hints.push(hint);
                }
            }
        }
    }

    /// 記憶領域のスナップショットを1日1つ取り、backup_keep 日分だけ残す
    fn backup(&self, now: u64) {
        if self.notes.is_empty() {
            return;
        }
        let dir = backup_dir(&self.file);
        let _ = std::fs::create_dir_all(&dir);
        let _ = std::fs::write(
            dir.join(format!("memory-{}.md", date_of(now))),
            self.render(),
        );
        for old in backups(&self.file).into_iter().skip(self.set().backup_keep) {
            let _ = std::fs::remove_file(dir.join(old));
        }
    }

    // ---- 道具の中身

    /// id（"u12"）か、言葉をふくむ記憶を1つ探す
    fn find_one(&self, query: &str) -> Result<usize, String> {
        let q = query.trim();
        if let Some(i) = id_of(q).and_then(|id| self.index(id)) {
            return Ok(i);
        }
        let hits: Vec<usize> = (0..self.notes.len())
            .filter(|&i| self.notes[i].text.contains(q))
            .collect();
        match hits.as_slice() {
            [i] => Ok(*i),
            [] => Err(format!("「{q}」の記憶がない。recall で確かめて")),
            _ => Err(format!(
                "「{q}」をふくむ記憶が {} 個ある。id（[u12] の u12）で指定して",
                hits.len()
            )),
        }
    }

    /// いっぱいで断るときのわけ
    fn full(&self, kind: Kind) -> Option<String> {
        let spec = kind.spec();
        let count = self
            .notes
            .iter()
            .filter(|n| !n.short && !n.dormant && n.kind == kind)
            .count();
        match spec.full {
            Some(what) if count >= spec.max => Some(format!(
                "{}が {} 件でいっぱい。{what}",
                spec.title, spec.max
            )),
            _ => None,
        }
    }

    /// 覚える。断ったときは、そのわけ（AI に返す）
    pub fn remember(&mut self, args: &Remember) -> Result<String, String> {
        // 機微な内容は、ほかのどのルールよりも先に断る（文・きっかけ・気持ちのどれでも）
        let max = self.set().text_max;
        let text = check(&args.text, max)?;
        let cues: Vec<String> = args
            .cues
            .iter()
            .filter_map(|c| check(c, 12).ok())
            .take(4)
            .collect();
        let feeling = Some(clean(&args.feeling))
            .filter(|f| !f.is_empty() && f.chars().count() <= 8 && sensitive(f).is_none());
        let now = now();
        let kind = args.kind.ok_or_else(kinds_help)?;
        let source = args
            .source
            .ok_or("source は said（使う人が言った）か guessed（推測した）")?;
        if kind == Kind::Change {
            return Err("印象の移り変わりは、印象を replace すると NEMU. が自動で残す".into());
        }
        let day = match (args.day.trim(), kind) {
            (d, _) if !d.is_empty() => Some(normalize_day(d, now).ok_or(format!(
                "day「{d}」が読めない。26-12-08 の形か、今日・明日で書いて"
            ))?),
            (_, Kind::Promise) if args.replace.trim().is_empty() => {
                return Err(
                    "約束には day（期限）を書いて。決まっていなければ聞くか、明日にして".into(),
                )
            }
            (_, Kind::Milestone) if args.replace.trim().is_empty() => Some(date_of(now)),
            _ => None,
        };
        let about: Vec<u32> = args
            .about
            .iter()
            .filter_map(|a| id_of(a))
            .filter(|id| self.index(*id).is_some())
            .collect();
        let learn = self.set().learn;

        // ---- 古い記憶を直す（言いかえ・まとめ直し・考えが変わった）
        if !args.replace.trim().is_empty() {
            let i = self.find_one(&args.replace)?;
            let before = self.notes[i].clone();
            let changed = before.text != text;
            // 矛盾を確かめる：本人が言った・書いたことは、確かめずに変えない
            if before.source.by_user() && !args.checked && changed {
                return Err(format!(
                    "[{}]「{}」は{}こと。上書きせずに「前は〜って言ってたけど、変わった？」と確かめて、そうだと言われたら checked=true でもう一度",
                    before.label(),
                    before.text,
                    before.source.label()
                ));
            }
            // 正確な記録（約束・節目・名前・数字）は、言いかえない
            if before.exact() && !args.checked && changed {
                return Err(format!(
                    "[{}] は正確な記録なので、言いかえない。中身が変わったなら本人に確かめて checked=true で直して",
                    before.label()
                ));
            }
            // 印象が変わる速さの上限
            if before.kind == Kind::Impression && changed {
                let today = date_of(now);
                let last_change = self
                    .neighbors(before.id)
                    .iter()
                    .filter_map(|(o, _)| self.index(*o))
                    .filter(|&j| self.notes[j].kind == Kind::Change)
                    .map(|j| self.notes[j].date().to_string())
                    .max();
                let wait = self.set().impression_min_days;
                if let Some(d) = last_change.filter(|d| days_between(d, &today) < wait) {
                    return Err(format!(
                        "この印象は {d} に変わったばかり。印象は {wait} 日に1回までしか変えない。それまでは user や taste に書きためて"
                    ));
                }
            }
            let mut reply = format!("[{}] を直した: {text}", before.label());
            if before.kind == Kind::Impression && changed {
                // 前の印象を、移り変わりとして残す
                let mut change = self.new_note(Kind::Change, before.source, before.text.clone());
                change.count = before.count;
                let change_id = change.id;
                self.notes.push(change);
                self.make_room(Kind::Change, change_id);
                self.link(change_id, before.id, 0.5);
                reply.push_str("。前の印象は移り変わりに残した");
            }
            let conversation = self.conversation();
            let n = &mut self.notes[i];
            if args.checked {
                // 考えや事実が変わった：回数は1から、元の記録は持たない
                n.count = 1;
                n.source = source;
                n.origin = None;
            } else {
                // 思い出して言いかえた：最初の記録を残す
                if changed && n.origin.is_none() {
                    n.origin = Some(before.text.clone());
                }
                n.count += 1;
                n.source = n.source.surer(source);
            }
            n.text = text;
            n.last = conversation;
            n.dormant = false;
            if day.is_some() {
                n.day = day;
            }
            if feeling.is_some() {
                n.feeling = feeling;
            }
            for c in cues {
                if !n.cues.contains(&c) && n.cues.len() < 6 {
                    n.cues.push(c);
                }
            }
            let id = n.id;
            if args.checked {
                // 事実が変わったら、つながりの重みを半分にし、つながった印象を見直してもらう
                let mut impressions = Vec::new();
                for (o, w) in self.neighbors(id) {
                    self.links.insert(pair(id, o), w * 0.5);
                    if let Some(j) = self.index(o) {
                        if self.notes[j].kind == Kind::Impression {
                            impressions.push(format!(
                                "[{}]「{}」",
                                self.notes[j].label(),
                                self.notes[j].text
                            ));
                        }
                    }
                }
                if !impressions.is_empty() {
                    reply.push_str(&format!(
                        "。つながった印象 {} が合わなくなっていたら、replace で直して",
                        impressions.join(" ")
                    ));
                }
            }
            for a in about {
                self.link(id, a, learn);
            }
            self.use_note(id);
            self.save();
            return Ok(reply);
        }

        // ---- 印象は、意味記憶のまとまりから作る
        if kind == Kind::Impression {
            let base: Vec<u32> = about
                .iter()
                .copied()
                .filter(|&id| {
                    self.index(id).is_some_and(|i| {
                        self.notes[i].kind.spec().tier == Tier::Semantic && !self.notes[i].short
                    })
                })
                .collect();
            if base.is_empty() {
                return Err("印象は、もとになる意味記憶の id を about に書いて作る（例：about=u3,u5）。recall で探して".into());
            }
            if let Some(why) = self.full(kind) {
                return Err(why);
            }
            let mut note = self.new_note(kind, source, text.clone());
            note.cues = cues;
            let id = note.id;
            self.notes.push(note);
            let w = self.set().cluster_link.max(learn);
            for b in base {
                self.link(id, b, w);
            }
            self.use_note(id);
            self.save();
            return Ok(format!("印象 [i{id}] を作った: {text}"));
        }

        // ---- 同じ文がもうあれば、まとめて回数を増やす（眠っていたら起きる）
        if let Some(i) = self
            .notes
            .iter()
            .position(|n| n.kind == kind && n.text == text)
        {
            let before = self.strength(&self.notes[i]);
            let id = self.notes[i].id;
            self.use_note(id);
            let conversation = self.conversation();
            let n = &mut self.notes[i];
            n.count += 1;
            n.source = n.source.surer(source);
            n.last = conversation;
            n.keep |= args.keep;
            n.carry |= args.carry;
            if feeling.is_some() {
                n.feeling = feeling;
            }
            for c in cues {
                if !n.cues.contains(&c) && n.cues.len() < 6 {
                    n.cues.push(c);
                }
            }
            for a in about {
                self.link(id, a, learn);
            }
            let n = &self.notes[i];
            let mut reply = format!(
                "[{}] {} 回目: {text}（{}）",
                n.label(),
                n.count,
                self.confidence(n)
            );
            let semantic = n.kind.spec().tier == Tier::Semantic && n.kind != Kind::Core && !n.short;
            if semantic && before < self.set().strong && self.strength(n) >= self.set().strong {
                reply.push_str(&format!(
                    "。濃くなったので、NEMU. から見た印象を kind=impression・about={} で書いて（例：「よく〜を頼む人」）",
                    n.label()
                ));
            }
            if n.kind == Kind::Mood && self.calm(now) {
                reply.push_str("。疲れや焦りが続いているので、しばらく返事は短く、こちらからの話題や約束の声かけは控えめにする");
            }
            self.save();
            return Ok(reply);
        }

        // ---- 新しい記憶。名前・呼び方は、会話のあとを待たずに意味記憶へ。ほかは、まず短期記憶に書く
        let short = kind != Kind::Core;
        if !short {
            if let Some(why) = self.full(kind) {
                return Err(why);
            }
        }
        let mut note = self.new_note(kind, source, text.clone());
        note.short = short;
        note.day = day;
        note.feeling = feeling;
        note.cues = cues;
        note.keep = args.keep;
        note.carry = args.carry;
        let id = note.id;
        let label = note.label();
        self.notes.push(note);
        for a in about {
            self.link(id, a, learn);
        }
        self.use_note(id);
        while self.notes.iter().filter(|n| n.short).count() > self.set().short_max {
            let Some(i) = self.weakest(|n| n.short && n.id != id && !n.keep, true) else {
                break;
            };
            self.remove(i);
        }
        let mut reply = format!(
            "[{label}] を{}に書いた: {text}",
            if short {
                "短期記憶"
            } else {
                "意味記憶"
            }
        );
        let total = self.notes.iter().filter(|n| !n.short).count();
        if total >= self.set().near_full {
            reply.push_str(&format!(
                "。記憶が {total}/{} 件。skill「memory-care」を読んで、薄い記憶をまとめて",
                self.set().total_max
            ));
        }
        self.save();
        Ok(reply)
    }

    /// 作業・目標・約束が終わった：節目にして、つながりを引き継ぐ
    pub fn finish(&mut self, query: &str) -> Result<String, String> {
        let i = self.find_one(query)?;
        let n = self.notes[i].clone();
        if !matches!(n.kind, Kind::Work | Kind::Goal | Kind::Promise) {
            return Err(format!("[{}] は作業・目標・約束ではない", n.label()));
        }
        let what = match n.kind {
            Kind::Goal => "叶った",
            Kind::Promise => "約束を果たした",
            _ => "終わった",
        };
        let text: String = format!("{what}: {}", n.text)
            .chars()
            .take(self.set().text_max)
            .collect();
        let mut milestone = self.new_note(Kind::Milestone, n.source, text.clone());
        milestone.count = n.count;
        milestone.day = Some(date_of(now()));
        milestone.feeling = n.feeling.clone();
        milestone.cues = n.cues.clone();
        let mid = milestone.id;
        self.notes.push(milestone);
        for (o, w) in self.neighbors(n.id) {
            self.link(mid, o, w);
        }
        self.remove(i);
        self.make_room(Kind::Milestone, mid);
        self.use_note(mid);
        self.save();
        Ok(format!("節目 [m{mid}] にした: {text}。一緒にやったことなら、NEMU. の思い出（kind=nemu）にも残せる"))
    }

    /// recall：言葉・きっかけ・id に合う記憶と、つながりから思い出した記憶。
    /// 眠っている記憶は、deep のときか、起きている記憶に何も見つからなかったときだけ探す（忘れたふり）
    pub fn recall(&mut self, query: &str, kind: Option<Kind>, deep: bool) -> String {
        let words: Vec<&str> = query.split_whitespace().collect();
        let hit = |n: &Note| {
            kind.is_none_or(|k| n.kind == k)
                && (words.is_empty()
                    || words.iter().any(|w| {
                        n.text.contains(w)
                            || n.label() == *w
                            || n.cues
                                .iter()
                                .any(|c| c.contains(w) || w.contains(c.as_str()))
                    }))
        };
        let mut hits: Vec<u32> = self
            .notes
            .iter()
            .filter(|n| (deep || !n.dormant) && hit(n))
            .map(|n| n.id)
            .collect();
        let mut woke = false;
        if hits.is_empty() {
            hits = self.notes.iter().filter(|n| hit(n)).map(|n| n.id).collect();
            woke = !hits.is_empty();
        }
        if hits.is_empty() {
            // 言葉が合う記憶がない。言い方が違うだけかもしれないので（「食べ物」と聞かれて、記憶は「カレーが好き」など）、
            // いまある記憶を濃いものから見せて、AI に選ばせる。見せるだけで、使ったことにはしない（つながりも答え合わせも変えない）
            let mut near: Vec<u32> = self
                .notes
                .iter()
                .filter(|n| !n.dormant && kind.is_none_or(|k| n.kind == k))
                .map(|n| n.id)
                .collect();
            if near.is_empty() {
                return format!("「{query}」の記憶はない");
            }
            self.strongest_first(&mut near);
            near.truncate(self.set().recall_max);
            return format!(
                "「{query}」という言葉の記憶はない。言い方が違うだけかもしれないので、いまある記憶を濃いものから出す。この中になければ、まだ聞いていない。\n{}",
                self.sections(|n| near.contains(&n.id), true)
            );
        }
        // 活性化の広がり：見つかった記憶から、重みに応じて2歩までたどる。気持ち付きの記憶は思い出しやすい
        let min = if self.calm(now()) {
            self.set().spread_min_calm
        } else {
            self.set().spread_min
        };
        let mut act: HashMap<u32, f64> = HashMap::new();
        if !words.is_empty() {
            for &h in &hits {
                for (o, w) in self.neighbors(h) {
                    let second: Vec<(u32, f64)> = self
                        .neighbors(o)
                        .into_iter()
                        .map(|(p, w2)| (p, w * w2))
                        .collect();
                    for (id, a) in std::iter::once((o, w)).chain(second) {
                        let Some(j) = self.index(id) else { continue };
                        let a = if self.notes[j].feeling.is_some() {
                            (a * 1.5).min(1.0)
                        } else {
                            a
                        };
                        if !hits.contains(&id) && !self.notes[j].dormant && a >= min {
                            let e = act.entry(id).or_insert(0.0);
                            *e = e.max(a);
                        }
                    }
                }
            }
        }
        // 多いときは、濃いものから recall_max 件だけ返す（軽さのため）
        let found = hits.len();
        self.strongest_first(&mut hits);
        hits.truncate(self.set().recall_max);
        // 思い出した記憶は使われたものとして、同じ会話の中でつながりが強くなる。眠っていた記憶は起きる
        for &h in hits.iter().take(6) {
            self.use_note(h);
        }
        // 読み方（LEGEND）は、いつも渡す分に書いてあるので、ここでは繰り返さない
        let mut out = String::new();
        if woke {
            out.push_str("（眠っていた記憶から見つけた）\n");
        }
        out.push_str(&self.sections(|n| hits.contains(&n.id), true));
        if found > hits.len() {
            out.push_str(&format!(
                "（ほかに {} 件ある。濃いものから出した。query や kind でしぼって）\n",
                found - hits.len()
            ));
        }
        if !act.is_empty() {
            let mut spread: Vec<(u32, f64)> = act.into_iter().collect();
            spread.sort_by(|a, b| b.1.total_cmp(&a.1).then(a.0.cmp(&b.0)));
            out.push_str("## つながりで思い出したもの（思い出しやすさ 0〜1）\n");
            for (id, a) in spread.into_iter().take(8) {
                if let Some(i) = self.index(id) {
                    out.push_str(&format!(
                        "{}（思い出しやすさ {a:.2}）\n",
                        self.line(&self.notes[i], true).trim_end()
                    ));
                }
            }
        }
        self.save();
        out
    }

    /// id を、濃い記憶から順に並べる（同じ濃さなら古い id から）
    fn strongest_first(&self, ids: &mut [u32]) {
        let strength = |id: &u32| {
            self.index(*id)
                .map(|i| self.strength(&self.notes[i]))
                .unwrap_or(0.0)
        };
        ids.sort_by(|a, b| strength(b).total_cmp(&strength(a)).then(a.cmp(b)));
    }

    /// `query`（id か言葉）の記憶を本当に消して、消したものを返す（「消して」「忘れて」と言われたとき）
    pub fn forget_matching(&mut self, query: &str) -> Vec<String> {
        let ids: Vec<u32> = match id_of(query).filter(|id| self.index(*id).is_some()) {
            Some(id) => vec![id],
            None => self
                .notes
                .iter()
                .filter(|n| n.text.contains(query))
                .map(|n| n.id)
                .collect(),
        };
        let mut gone = Vec::new();
        for id in ids {
            if let Some(i) = self.index(id) {
                gone.push(self.remove(i).text);
            }
        }
        if !gone.is_empty() {
            self.save();
        }
        gone
    }

    // ---- 文にする

    /// 1行：「- [u3] 文（出どころ・回数・濃さ・確信度・…・いつの会話）」
    pub fn line(&self, n: &Note, with_links: bool) -> String {
        let mut attrs = Vec::new();
        match (n.kind, &n.day) {
            (Kind::Promise, Some(d)) => attrs.push(format!("期限 {d}")),
            (_, Some(d)) => attrs.push(format!("日付 {d}")),
            _ => {}
        }
        attrs.push(n.source.label().to_string());
        attrs.push(format!("{}回", n.count));
        attrs.push(format!("濃さ {:.1}", self.strength(n)));
        attrs.push(self.confidence(n).to_string());
        if let Some(f) = &n.feeling {
            attrs.push(format!("気持ち {f}"));
        }
        if n.kind == Kind::Goal {
            let done = self
                .neighbors(n.id)
                .iter()
                .filter(|(o, _)| {
                    self.index(*o)
                        .is_some_and(|j| self.notes[j].kind == Kind::Milestone)
                })
                .count();
            attrs.push(format!("進み具合 節目{done}件"));
        }
        if !n.cues.is_empty() {
            attrs.push(format!("きっかけ {}", n.cues.join("/")));
        }
        if let Some(o) = &n.origin {
            attrs.push(format!("元の記録「{o}」"));
        }
        if n.dormant {
            attrs.push("眠っている".into());
        }
        match n.need {
            Some(true) if n.short => attrs.push("必要予想".into()),
            Some(false) => attrs.push("不要予想".into()),
            _ => {}
        }
        if n.keep {
            attrs.push("覚えてと言われた".into());
        }
        if n.carry {
            attrs.push("途中".into());
        }
        attrs.push(format!("{} の会話", n.last));
        if with_links {
            let near: Vec<String> = self
                .neighbors(n.id)
                .into_iter()
                .take(3)
                .filter_map(|(o, w)| {
                    self.index(o)
                        .map(|j| format!("{} 重み{w:.2}", self.notes[j].label()))
                })
                .collect();
            if !near.is_empty() {
                attrs.push(format!("つながり {}", near.join(" ")));
            }
        }
        format!("- [{}] {}（{}）\n", n.label(), n.text, attrs.join("・"))
    }

    /// 層ごとの見出しの下に、filter に合う記憶を並べる。中身のない見出しは出さない
    pub fn sections(&self, filter: impl Fn(&Note) -> bool, with_links: bool) -> String {
        let mut out = String::new();
        let tiers = [
            (
                Tier::Impression,
                "## 印象（NEMU. から見た使う人。意味記憶の強いまとまりから作る）\n",
            ),
            (
                Tier::Semantic,
                "## 意味記憶（繰り返されて確かになった事実・好み）\n",
            ),
            (
                Tier::Episode,
                "## エピソード記憶（いつ、何があったか。使う人のものと NEMU. 自身のもの）\n",
            ),
        ];
        for (tier, heading) in tiers {
            let mut part = String::new();
            for kind in Kind::ALL.into_iter().filter(|k| k.spec().tier == tier) {
                let lines: String = self
                    .notes
                    .iter()
                    .filter(|n| !n.short && n.kind == kind && filter(n))
                    .map(|n| self.line(n, with_links))
                    .collect();
                if !lines.is_empty() {
                    if tier != Tier::Impression {
                        part.push_str(&format!(
                            "### {}（{}）\n",
                            kind.spec().title,
                            kind.spec().key
                        ));
                    }
                    part.push_str(&lines);
                }
            }
            if !part.is_empty() {
                out.push_str(heading);
                out.push_str(&part);
            }
        }
        let short: String = self
            .notes
            .iter()
            .filter(|n| n.short && filter(n))
            .map(|n| self.line(n, with_links))
            .collect();
        if !short.is_empty() {
            out.push_str("## 短期記憶（今の会話のメモ。会話が終わると、必要予想は下の層へ送り、不要予想は眠らせる）\n");
            out.push_str(&short);
        }
        out
    }

    /// memory.md の中身（記憶領域）
    pub fn render(&self) -> String {
        let mut out = format!("# NEMU. の記憶\n{LEGEND}");
        out.push_str(&self.sections(|_| true, false));
        if !self.links.is_empty() {
            out.push_str("## つながり（記憶どうしを結ぶ。一緒に使われると重みが強く、使われないと弱くなる）\n");
            for (&(a, b), &w) in &self.links {
                let (Some(i), Some(j)) = (self.index(a), self.index(b)) else {
                    continue;
                };
                let feel = if w >= 0.6 {
                    "強い"
                } else if w >= 0.3 {
                    "ふつう"
                } else {
                    "弱い"
                };
                out.push_str(&format!(
                    "- {} ⇄ {} 重み {w:.2}（{feel}）\n",
                    self.notes[i].label(),
                    self.notes[j].label()
                ));
            }
        }
        if self.habit.total() > 0 {
            out.push_str("## 話しかけてくる時間（回数）\n");
            let bands: Vec<String> = (0..5)
                .map(|i| format!("{} {}", BANDS[i], self.habit.bands[i]))
                .collect();
            let days: Vec<String> = (0..7)
                .map(|i| format!("{} {}", DAYS[i], self.habit.days[i]))
                .collect();
            out.push_str(&format!(
                "- 時間帯: {}\n- 曜日: {}\n",
                bands.join("・"),
                days.join("・")
            ));
        }
        out
    }

    /// いつも渡す分に入るか：印象と、いま必要なもの（名前・好き嫌い・作業・目標・近い約束・近い記念日・持ち越した短期記憶）
    fn always_has(&self, n: &Note, now: u64) -> bool {
        if n.dormant {
            return false;
        }
        let today = date_of(now);
        match n.kind {
            Kind::Impression | Kind::Core | Kind::Work | Kind::Goal | Kind::Taste => true,
            Kind::Promise => n
                .day
                .as_deref()
                .is_some_and(|d| days_between(&today, d) <= 1),
            Kind::Milestone if !n.short => n.day.as_deref().is_some_and(|d| {
                let (_, m, dd) = ymd(secs_of(d));
                let (y, _, _) = ymd(now);
                let ahead = days_between(&today, &format!("{:02}-{m:02}-{dd:02}", y % 100));
                d != today && (0..=self.set().anniversary_days).contains(&ahead)
            }),
            _ => n.short,
        }
    }

    /// 頭脳を起動するときに渡す記憶
    pub fn always(&self, now: u64) -> String {
        let mut out =
            format!("# いま覚えていること（NEMU. が選んだ分。ほかは recall で読む）\n{LEGEND}");
        out.push_str(&self.sections(|n| self.always_has(n, now), false));
        if self.calm(now) {
            out.push_str("## いまの様子\n- 疲れや焦りが続いているみたい。返事は短めに、こちらからの話題や声かけは控えめに\n");
        }
        if let Some(habit) = self.habit.summary() {
            out.push_str(&format!("## 話しかけてくる時間\n- {habit}\n"));
        }
        out
    }

    /// いま声をかけるべき約束。よく話す時間帯に、1つの約束につき1日1回だけ。
    /// 深夜と、声かけを嫌がられているときは出さない。控えめのときは、1日に1回まで
    pub fn due_reminder(&mut self, now: u64) -> Option<String> {
        let today = date_of(now);
        let hour = now % 86400 / 3600;
        let usual = self.habit.usual_bands();
        let good_time = if usual.is_empty() {
            (9..22).contains(&hour)
        } else {
            usual.contains(&band(hour))
        };
        let dislikes = self.notes.iter().any(|n| {
            n.kind == Kind::Taste
                && !n.dormant
                && n.text.contains("声かけ")
                && ["いや", "嫌", "やめ", "うるさ", "いらない"]
                    .iter()
                    .any(|w| n.text.contains(w))
        });
        if !good_time || dislikes || band(hour) == 4 {
            return None;
        }
        if self.calm(now) && self.sys.reminded.iter().any(|r| r.starts_with(&today)) {
            return None;
        }
        let n = self.notes.iter().find(|n| {
            n.kind == Kind::Promise
                && !n.short
                && !n.dormant
                && n.day.as_deref().is_some_and(|d| d <= today.as_str())
                && !self
                    .sys
                    .reminded
                    .contains(&format!("{today} {}", n.label()))
        })?;
        let line = if n.day.as_deref() == Some(today.as_str()) {
            format!("今日は「{}」の約束の日だよ", n.text)
        } else {
            format!("「{}」の約束、まだだったよね", n.text)
        };
        let key = format!("{today} {}", n.label());
        self.sys.reminded.push(key);
        self.save();
        Some(line)
    }
}

pub fn kinds_help() -> String {
    let keys: Vec<&str> = Kind::ALL
        .iter()
        .map(|k| k.spec().key)
        .filter(|k| *k != "change")
        .collect();
    format!("kind は {} のどれか", keys.join("・"))
}

pub fn backup_dir(file: &std::path::Path) -> PathBuf {
    file.with_file_name("memory-backups")
}

/// バックアップのファイル名（新しい順）
pub fn backups(file: &std::path::Path) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(backup_dir(file))
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|n| n.starts_with("memory-") && n.ends_with(".md"))
        .collect();
    names.sort();
    names.reverse();
    names
}
