use super::mind::{Memory, Remember};
use super::store::*;
use std::path::PathBuf;

fn fresh(name: &str) -> (PathBuf, Memory) {
    let dir = std::env::temp_dir().join(format!("nemu-memory-test-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let file = dir.join("memory.md");
    (file.clone(), Memory::load(file))
}

fn says(kind: Kind, text: &str) -> Remember {
    Remember {
        kind: Some(kind),
        source: Some(Source::Said),
        text: text.into(),
        ..Default::default()
    }
}

fn guess(kind: Kind, text: &str) -> Remember {
    Remember {
        source: Some(Source::Guessed),
        ..says(kind, text)
    }
}

fn texts(m: &Memory, pick: impl Fn(&Note) -> bool) -> Vec<String> {
    m.notes
        .iter()
        .filter(|n| pick(n))
        .map(|n| n.text.clone())
        .collect()
}

/// 26-12-01 20:00（日本時間）
fn t0() -> u64 {
    secs_of("26-12-01") + 20 * 3600
}

const HOUR: u64 = 3600;
const DAY: u64 = 86400;

#[test]
fn file_is_readable_and_round_trips() {
    let (file, mut m) = fresh("format");
    m.begin_turn(t0(), "");
    m.remember(&says(Kind::Core, "呼び方はタロちゃん")).unwrap();
    let mut r = guess(Kind::User, "夜に作業することが多い");
    r.cues = vec!["夜ふかし".into()];
    r.feeling = "たのしい".into();
    m.remember(&r).unwrap();
    m.end_turn();
    let text = std::fs::read_to_string(&file).unwrap();
    for part in [
        "読み方: ",
        "## 意味記憶",
        "### 名前・呼び方（core）",
        "呼び方はタロちゃん（本人が言った・1回・濃さ ",
        "・確か・",
        "## 短期記憶",
        "（推測・1回・",
        "・仮・気持ち たのしい・きっかけ 夜ふかし・",
        "## つながり",
        " 重み 0.30（ふつう）",
        "## 話しかけてくる時間",
    ] {
        assert!(text.contains(part), "「{part}」がない:\n{text}");
    }
    let mut again = Memory::load(file);
    again.notes.sort_by_key(|n| n.id);
    m.notes.sort_by_key(|n| n.id);
    assert_eq!(again.notes, m.notes);
    assert_eq!(again.links, m.links);
    assert_eq!(again.habit, m.habit);
}

#[test]
fn sensitive_comes_first() {
    let (_, mut m) = fresh("secret");
    for text in [
        "パスワードは hunter2",
        "電話は 090-1234-5678",
        "来週病院に行く",
        "a@b.com が連絡先",
        "東京都港区1丁目",
    ] {
        assert!(m.remember(&says(Kind::User, text)).is_err(), "{text}");
        let mut p = says(Kind::Promise, text);
        p.day = "明日".into();
        assert!(m.remember(&p).is_err(), "{text}");
    }
    assert!(m.remember(&says(Kind::User, &"あ".repeat(61))).is_err());
    // きっかけや気持ちに入れても残らない
    let mut r = says(Kind::User, "プリンが好き");
    r.cues = vec!["パスワード".into(), "おやつ".into()];
    r.feeling = "病気".into();
    m.remember(&r).unwrap();
    assert_eq!(m.notes[0].cues, ["おやつ"]);
    assert_eq!(m.notes[0].feeling, None);
    assert_eq!(m.notes.len(), 1);
}

#[test]
fn short_memory_predicts_and_never_just_drops() {
    let (_, mut m) = fresh("short");
    m.begin_turn(t0(), "");
    m.remember(&guess(Kind::User, "猫を飼っていそう")).unwrap(); // 一度だけの推測：不要予想 → 眠る（消えない）
    m.remember(&says(Kind::User, "プリンが好き")).unwrap(); // 本人が言った：必要予想
    let mut p = says(Kind::Promise, "発表の練習を聞く");
    p.day = "明日".into();
    m.remember(&p).unwrap(); // 約束：必ず残る
    let mut c = guess(Kind::Event, "スライドを直している");
    c.carry = true;
    m.remember(&c).unwrap(); // 途中：1回だけ持ち越す
    m.end_turn();
    let need = |m: &Memory, t: &str| m.notes.iter().find(|n| n.text == t).unwrap().need;
    assert_eq!(need(&m, "猫を飼っていそう"), Some(false));
    assert_eq!(need(&m, "プリンが好き"), Some(true));

    // 2時間あけて話しかけると、眠っている間の整理が走る
    m.begin_turn(t0() + 2 * HOUR, "");
    assert_eq!(texts(&m, |n| n.short), ["スライドを直している"]);
    assert_eq!(texts(&m, |n| n.dormant), ["猫を飼っていそう"]);
    assert!(texts(&m, |n| !n.short && !n.dormant).contains(&"プリンが好き".to_string()));
    assert!(texts(&m, |n| !n.short && !n.dormant).contains(&"発表の練習を聞く".to_string()));
    // 眠っている記憶は、いつも渡す分にもふつうの recall にも出ないが、探せば見つかって起きる（忘れたふり）
    assert!(!m.always(t0() + 2 * HOUR).contains("猫"));
    assert!(m.recall("プリン 猫", None, false).contains("プリンが好き"));
    assert!(!m.recall("プリン 猫", None, false).contains("猫を"));
    let found = m.recall("猫", None, false);
    assert!(
        found.contains("眠っていた記憶から見つけた") && found.contains("猫を飼っていそう"),
        "{found}"
    );
    assert!(texts(&m, |n| n.dormant).is_empty());
    // 不要予想が外れたので、答え合わせで、この種類は次から残す側に倒れる
    let g = &m.sys.grades["user"];
    assert_eq!((g.misses, g.bias > 0.0), (1, true));
    // 「消して」と言われたものだけ、本当に消える
    assert_eq!(m.forget_matching("猫"), ["猫を飼っていそう"]);
    let gone = m.recall("猫", None, true);
    assert!(
        gone.contains("記憶はない") && !gone.contains("猫を"),
        "{gone}"
    );
}

#[test]
fn recall_shows_what_it_has_when_the_words_differ() {
    let (_, mut m) = fresh("near");
    m.begin_turn(t0(), "");
    m.remember(&guess(Kind::User, "カレーが好き")).unwrap();
    m.remember(&says(Kind::Core, "呼び方はタロちゃん")).unwrap();
    m.end_turn();
    let links = m.links.len();
    // 「食べ物」という言葉はどの記憶にもない。「ない」で終わらせず、いまある記憶を見せて AI に選ばせる
    let near = m.recall("食べ物", None, false);
    assert!(
        near.starts_with("「食べ物」という言葉の記憶はない。言い方が違うだけかもしれない"),
        "{near}"
    );
    assert!(near.contains("] カレーが好き（推測・1回・"), "{near}");
    // 見せただけなので、使ったことにはしない（つながりは増えない）
    m.end_turn();
    assert_eq!(m.links.len(), links);
    // 種類でしぼって、その種類が1件もなければ「ない」
    assert_eq!(
        m.recall("食べ物", Some(Kind::Goal), false),
        "「食べ物」の記憶はない"
    );
    // 眠っている記憶は、言葉が合わなければ見せない（忘れたふり）
    let i = m
        .notes
        .iter()
        .position(|n| n.text == "カレーが好き")
        .unwrap();
    m.notes[i].dormant = true;
    assert!(!m.recall("食べ物", None, true).contains("カレー"));
}

#[test]
fn links_grow_spread_and_make_impressions() {
    let (_, mut m) = fresh("links");
    let facts = ["夜に作業する", "コーヒーが好き", "ゲームを作っている"];
    // 同じ組み合わせが4回の会話で使われると、強くつながる
    for k in 0..4 {
        m.begin_turn(t0() + k * HOUR, "");
        for t in facts {
            m.remember(&says(Kind::User, t)).unwrap();
        }
        m.end_turn();
    }
    assert!(
        m.links.len() == 3 && m.links.values().all(|&w| w >= 0.5),
        "{:?}",
        m.links
    );
    m.sleep(t0() + 5 * HOUR);
    assert!(
        m.hints.iter().any(|h| h.contains("kind=impression")),
        "{:?}",
        m.hints
    );
    // メモは、次に話しかけられたときの前置きで AI に渡る
    assert!(m.begin_turn(t0() + 6 * HOUR, "").contains("NEMU. のメモ"));
    // 1つを思い出すと、つながったものも出てくる（活性化の広がり）
    let r = m.recall("コーヒー", None, false);
    assert!(
        r.contains("つながりで思い出したもの") && r.contains("夜に作業する"),
        "{r}"
    );
    // 印象は意味記憶の id から作り、まとまりから濃さをもらう
    let ids: Vec<String> = m
        .notes
        .iter()
        .filter(|n| n.kind == Kind::User)
        .map(|n| n.label())
        .collect();
    let mut imp = guess(Kind::Impression, "夜にこつこつ作る人");
    assert!(m.remember(&imp).is_err());
    imp.about = ids;
    m.remember(&imp).unwrap();
    let i = m
        .notes
        .iter()
        .find(|n| n.kind == Kind::Impression)
        .unwrap()
        .clone();
    assert!(m.strength(&i) > m.strength(&m.notes[0]));
    // 印象を変えると、前の印象が移り変わりに残る。続けては変えられない（変わる速さの上限）
    let mut change = guess(Kind::Impression, "朝型になった人");
    change.replace = i.label();
    m.remember(&change).unwrap();
    assert_eq!(
        texts(&m, |n| n.kind == Kind::Change),
        ["夜にこつこつ作る人"]
    );
    let mut again = guess(Kind::Impression, "昼型になった人");
    again.replace = i.label();
    assert!(m.remember(&again).unwrap_err().contains("7 日に1回"));
    // 使われないつながりは弱まり、消える
    m.fade(t0() + 200 * DAY);
    assert!(m.links.is_empty(), "{:?}", m.links);
}

#[test]
fn contradictions_exact_records_and_rewording() {
    let (_, mut m) = fresh("contradict");
    m.begin_turn(t0(), "");
    m.remember(&says(Kind::Core, "呼び方はタロちゃん")).unwrap();
    let mut r = says(Kind::Core, "呼び方はタロウ");
    r.replace = "タロちゃん".into();
    assert!(m.remember(&r).unwrap_err().contains("確かめて"));
    r.checked = true;
    m.remember(&r).unwrap();
    assert_eq!(texts(&m, |n| n.kind == Kind::Core), ["呼び方はタロウ"]);
    // 推測した好みは、思い出したときに言いかえてよい。最初の記録は残る
    m.remember(&guess(Kind::User, "甘いものが好きそう"))
        .unwrap();
    let mut w = guess(Kind::User, "プリンのような甘いものが好き");
    w.replace = "甘いもの".into();
    m.remember(&w).unwrap();
    let n = m.notes.iter().find(|n| n.kind == Kind::User).unwrap();
    assert_eq!(n.origin.as_deref(), Some("甘いものが好きそう"));
    assert_eq!(n.confidence(), "確か");
    // 数字の入った記録は、推測でも言いかえない
    m.remember(&guess(Kind::Event, "3回目の発表だった"))
        .unwrap();
    let mut e = guess(Kind::Event, "何回か発表した");
    e.replace = "3回目".into();
    assert!(m.remember(&e).unwrap_err().contains("正確な記録"));
}

#[test]
fn finish_turns_work_into_milestone_and_goal_progress() {
    let (_, mut m) = fresh("finish");
    m.begin_turn(t0(), "");
    m.remember(&says(Kind::Goal, "ゲームを公開する")).unwrap();
    let goal = m.notes.last().unwrap().label();
    let mut w = says(Kind::Work, "タイトル画面を作る");
    w.about = vec![goal];
    m.remember(&w).unwrap();
    m.sleep(t0() + 60);
    m.finish("タイトル画面").unwrap();
    assert!(texts(&m, |n| n.kind == Kind::Milestone)
        .contains(&"終わった: タイトル画面を作る".to_string()));
    let g = m.notes.iter().find(|n| n.kind == Kind::Goal).unwrap();
    assert!(
        m.line(g, false).contains("進み具合 節目1件"),
        "{}",
        m.line(g, false)
    );
}

#[test]
fn feelings_last_longer_and_fading_only_sleeps() {
    let (_, mut m) = fresh("fade");
    m.begin_turn(t0(), "");
    m.remember(&says(Kind::Event, "散歩した")).unwrap();
    let mut happy = says(Kind::Event, "発表がうまくいった");
    happy.feeling = "うれしい".into();
    m.remember(&happy).unwrap();
    m.sleep(t0() + 60);
    // 出来事は 14 日で薄れる。気持ち付きは 28 日
    m.fade(t0() + 20 * DAY);
    assert_eq!(texts(&m, |n| n.dormant), ["散歩した"]);
    m.fade(t0() + 40 * DAY);
    assert_eq!(texts(&m, |n| n.dormant).len(), 2);
    // 眠っても消えてはいない
    assert_eq!(texts(&m, |n| n.kind == Kind::Event).len(), 2);
}

#[test]
fn calm_mood_cues_and_reminders() {
    let (_, mut m) = fresh("remind");
    m.begin_turn(t0(), "");
    let mut p = says(Kind::Promise, "発表の練習を聞く");
    p.day = date_of(t0());
    m.remember(&p).unwrap();
    let mut c = says(Kind::User, "コーヒーはブラック派");
    c.cues = vec!["コーヒー".into()];
    m.remember(&c).unwrap();
    m.sleep(t0() + 60);
    assert!(m
        .due_reminder(t0() + 120)
        .unwrap()
        .contains("発表の練習を聞く"));
    assert!(m.due_reminder(t0() + 180).is_none(), "同じ日に2回言わない");
    assert!(
        m.due_reminder(t0() + DAY - 17 * HOUR).is_none(),
        "深夜（3時）は言わない"
    );
    // きっかけの言葉を言われたら、その記憶が前置きで渡る
    let head = m.begin_turn(t0() + 2 * HOUR, "コーヒー飲みたいな");
    assert!(
        head.contains("きっかけで思い出したこと") && head.contains("ブラック派"),
        "{head}"
    );
    // 疲れが続くと「控えめ」になり、前置きにも出る
    m.remember(&guess(Kind::Mood, "疲れていそう")).unwrap();
    m.remember(&guess(Kind::Mood, "疲れていそう")).unwrap();
    assert!(m.calm(t0() + 2 * HOUR));
    assert!(m.begin_turn(t0() + 2 * HOUR + 60, "").contains("控えめ"));
    assert!(m.always(t0() + 2 * HOUR).contains("## いまの様子"));
}

#[test]
fn backup_and_restore() {
    let (file, mut m) = fresh("backup");
    m.begin_turn(t0(), "");
    m.remember(&says(Kind::Core, "呼び方はタロちゃん")).unwrap();
    m.sleep(t0() + 60);
    let names = super::mind::backups(&file);
    assert_eq!(names, ["memory-26-12-01.md"]);
    // 記憶領域が壊れても、バックアップから戻る
    std::fs::write(&file, "こわれた".repeat(200)).unwrap();
    let again = Memory::load(file);
    assert_eq!(
        texts(&again, |_| true),
        ["呼び方はタロちゃん", "はじめて話した日"]
    );
}

/// 軽さを数字で見る：`cargo test measure -- --nocapture`。上限まで入れたときの大きさと、処理の時間（docs/memory.md「軽さ」）
#[test]
fn old_memory_json_moves_in() {
    let dir = std::env::temp_dir().join(format!("nemu-memory-test-old-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    // 前の形で、26-11-28 21:00（日本時間）に覚えたこと
    let at = secs_of("26-11-28") + 21 * HOUR - 9 * HOUR;
    std::fs::write(
        dir.join("memory.json"),
        format!(r#"{{"user":[{{"text":"カレーが好き","at":{at}}}],"recent":[]}}"#),
    )
    .unwrap();
    let mut m = Memory::load(dir.join("memory.md"));
    assert_eq!(texts(&m, |n| n.source == Source::Guessed), ["カレーが好き"]);
    assert_eq!(m.notes[0].last, "26-11-28 21:00");
    // 前の形のファイルは消さない（「全部忘れる」のときだけ消す）
    assert!(dir.join("memory.json").exists());
    // はじめて話した日は、今日ではなく、引っ越した記憶のいちばん古い日
    m.begin_turn(t0(), "");
    let first = m.notes.iter().find(|n| n.kind == Kind::Milestone).unwrap();
    assert_eq!(first.day.as_deref(), Some("26-11-28"));
}

#[test]
fn measure_at_the_cap() {
    let (file, mut m) = fresh("cap");
    let mut now = t0();
    // 60 文字いっぱいの文を、上限をこえるまで覚えさせる（きっかけ・気持ち・つながり付き）
    for i in 0..600u64 {
        if i % 10 == 0 {
            now += HOUR;
            m.begin_turn(now, "");
        }
        let kind = [Kind::User, Kind::Event, Kind::Tool, Kind::Nemu, Kind::Taste][(i % 5) as usize];
        let mut r = says(kind, &format!("{i:03}{}", "あ".repeat(57)));
        r.cues = vec![format!("きっかけ{i}"), "ことば".into()];
        r.feeling = "うれしい".into();
        r.keep = true;
        m.remember(&r).unwrap();
        m.end_turn();
    }
    let t = std::time::Instant::now();
    m.sleep(now + HOUR);
    let sleep_ms = t.elapsed().as_secs_f64() * 1000.0;
    let long_term = m.notes.iter().filter(|n| !n.short).count();
    assert!(long_term <= m.set().total_max, "{long_term}");
    assert!(m.links.len() <= m.set().link_max);

    let t = std::time::Instant::now();
    m.save();
    let save_ms = t.elapsed().as_secs_f64() * 1000.0;
    let t = std::time::Instant::now();
    let recall = m.recall("ことば", Some(Kind::User), false);
    let recall_ms = t.elapsed().as_secs_f64() * 1000.0;
    let bytes = std::fs::metadata(&file).unwrap().len();
    let system = std::fs::metadata(file.with_file_name("memory-system.json"))
        .unwrap()
        .len();
    let always = m.always(now);
    // 言葉が合わなかったときに見せる分（濃いものから recall_max 件）
    let near = m.recall("どこにもない言葉", None, false);
    println!(
        "MEASURE notes={} links={} memory.md={}B ({}chars) system={}B always={}chars recall={}chars near={}chars sleep={sleep_ms:.1}ms save={save_ms:.1}ms recall={recall_ms:.1}ms",
        m.notes.len(),
        m.links.len(),
        bytes,
        m.render().chars().count(),
        system,
        always.chars().count(),
        recall.chars().count(),
        near.chars().count(),
    );
    assert!(near.chars().count() < 6000, "{}", near.chars().count());
    // 上限：記憶領域は 80 KB、いつも渡す分は 6,000 文字をこえない
    assert!(bytes < 80 * 1024, "{bytes}");
    assert!(always.chars().count() < 6000, "{}", always.chars().count());
    assert!(sleep_ms < 2000.0 && save_ms < 200.0 && recall_ms < 200.0);
}

#[test]
fn days_round_trip() {
    for secs in [0u64, 951_782_400, 1_796_000_000] {
        let d = date_of(secs);
        assert_eq!(date_of(secs_of(&d)), d);
    }
    let now = secs_of("26-12-07") + 3600;
    assert_eq!(normalize_day("明日", now).as_deref(), Some("26-12-08"));
    assert_eq!(normalize_day("1-05", now).as_deref(), Some("27-01-05"));
    assert_eq!(
        normalize_day("2026-12-24", now).as_deref(),
        Some("26-12-24")
    );
    assert_eq!(DAYS[weekday(now)], "月");
}

/// 読みやすさを AI で確かめるための見本（`tools/memory-check/fixture-memory.md`）が、いまの形と同じか。
/// 形を変えたら `UPDATE_FIXTURE=1 cargo test fixture` で作り直し、`tools/memory-check` の問題も合わせて直す
#[test]
fn fixture_is_current() {
    let (_, mut m) = fresh("fixture");
    let facts = [
        "夜に作業することが多い",
        "コーヒーはブラック派",
        "ゲームを作っている",
    ];
    for k in 0..4 {
        m.begin_turn(t0() + k * HOUR, "");
        for t in facts {
            let mut r = says(Kind::User, t);
            if t.contains("コーヒー") {
                r.cues = vec!["コーヒー".into(), "カフェ".into()];
            }
            m.remember(&r).unwrap();
        }
        m.end_turn();
    }
    m.remember(&says(Kind::Core, "呼び方はタロちゃん")).unwrap();
    m.remember(&says(Kind::Goal, "年内にゲームを公開する"))
        .unwrap();
    let mut p = says(Kind::Promise, "発表の練習を聞く");
    p.day = "26-12-03".into();
    m.remember(&p).unwrap();
    let mut n = guess(Kind::Nemu, "一緒にタイトル画面を作った");
    n.feeling = "うれしい".into();
    m.remember(&n).unwrap();
    m.remember(&guess(Kind::User, "猫を飼っていそう")).unwrap();
    m.sleep(t0() + 5 * HOUR);
    m.begin_turn(t0() + DAY, "");
    let ids: Vec<String> = m
        .notes
        .iter()
        .filter(|n| facts.contains(&n.text.as_str()))
        .map(|n| n.label())
        .collect();
    let mut imp = guess(Kind::Impression, "夜にこつこつゲームを作る人");
    imp.about = ids;
    m.remember(&imp).unwrap();
    m.remember(&guess(Kind::Tool, "Blender を使っていそう"))
        .unwrap();
    m.end_turn();
    let now = t0() + DAY;
    let text = format!(
        "{}\n<!-- ここから下は recall(query=\"コーヒー\") の答え -->\n{}",
        m.always(now),
        m.recall("コーヒー", None, false)
    );
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../tools/memory-check/fixture-memory.md"
    );
    let path = std::env::var("NEMU_FIXTURE").unwrap_or(path.to_string());
    if std::env::var("UPDATE_FIXTURE").is_ok() {
        std::fs::write(&path, &text).unwrap();
    }
    // Windows のクローンでは改行が CRLF になることがあるので、LF にそろえて比べる
    let saved = std::fs::read_to_string(&path)
        .unwrap_or_default()
        .replace("\r\n", "\n");
    assert_eq!(saved, text, "UPDATE_FIXTURE=1 で作り直して");
}
