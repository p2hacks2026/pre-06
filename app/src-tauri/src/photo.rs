//! ネムとネルカが撮った写真（#505）。箱庭で起きたことを、Codex CLI の画像生成（ChatGPT のプランの GPT Image）で
//! 1 枚の絵にして、グループチャットに LINE の写真として流す。
//!
//! - 描くのは時間がかかる（1 枚 数分）ので、1 枚ずつ裏で描く。描けたら `chat::post_photo` で流す
//! - 1 日に描くのは `PER_DAY` 枚まで。Codex が入っていなければ何もしない
//! - 写真は ドキュメント\NEMU\photos\ に残す（チャットの記録には名前だけ）
//! - 使う人もチャットに写真を添付できる（`chat_attach`）。頭脳には、ことばの中の「［写真：名前］」の印と一緒に画像を渡す

use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime};

use chrono::{Local, NaiveDateTime};
use tauri::AppHandle;

use crate::memory::Owner;

/// 1 日に描く写真の数の上限（使う人のプランを使いすぎないように）
pub const PER_DAY: usize = 1;
/// 1 枚にかける時間の上限（PC で試すと 1〜3 分）
const TIMEOUT: Duration = Duration::from_secs(12 * 60);
/// 写真に添えるひとことの長さの上限
const CAPTION_CHARS: usize = 40;

/// キャラの設定画（Codex に参考として渡す。顔・髪・服をそろえるため）
const REF_NEMU: &[u8] = include_bytes!("../assets/photo/nemu.jpg");
const REF_NELKA: &[u8] = include_bytes!("../assets/photo/nelka.jpg");

/// どんな写真か
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    /// 撮った子が写る自撮り
    Selfie,
    /// 撮った子は写らない、見たものの写真
    Thing,
}

/// 撮る写真の頼み
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Shot {
    /// 撮って送る子
    pub owner: Owner,
    pub kind: Kind,
    /// 何があったか（日記の文など）
    pub what: String,
    /// いつ（写真の明るさ・時間帯に使う）
    pub at: NaiveDateTime,
    /// 写真のあとに続けて流す発言（LINE の写真に続くことば）。写真が描けなければ `instead` を流す
    pub then: Vec<(Owner, String)>,
    /// 写真が描けなかったときに代わりに流す発言（「（雪だるまの写真）」など）
    pub instead: Vec<(Owner, String)>,
}

static QUEUE: Mutex<VecDeque<Shot>> = Mutex::new(VecDeque::new());
/// 描いている途中なら true（1 枚ずつ描く）
static DRAWING: AtomicBool = AtomicBool::new(false);

/// 写真のフォルダ（ドキュメント\NEMU\photos）
fn folder() -> Result<PathBuf, String> {
    let dir = crate::folder::root().join("photos");
    std::fs::create_dir_all(&dir).map_err(|e| format!("写真のフォルダを作れなかった: {e}"))?;
    Ok(dir)
}

/// 写真を頼む。今日の上限に達していたり、Codex がなかったりすれば、代わりの発言（`instead`）をすぐ流す
pub fn request(app: &AppHandle, shot: Shot) {
    let today = shot.at.date().format("%Y%m%d").to_string();
    let queued = QUEUE.lock().map(|q| q.len()).unwrap_or(0);
    let taken = folder().map(|dir| taken_on(&dir, &today)).unwrap_or(PER_DAY);
    if taken + queued >= PER_DAY || crate::cli::Brain::Codex.find().is_none() {
        crate::chat::post_to_group(app, shot.instead);
        return;
    }
    if let Ok(mut queue) = QUEUE.lock() {
        queue.push_back(shot);
    }
    if DRAWING.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || loop {
        while let Some(shot) = next_shot() {
            match draw(&shot) {
                Some((name, caption)) => crate::chat::post_photo(&app, &shot, name, caption),
                None => crate::chat::post_to_group(&app, shot.instead.clone()),
            }
        }
        DRAWING.store(false, Ordering::SeqCst);
        // やめるあいだに頼まれた分があれば、もう一度描く（ほかが描きはじめていれば任せる）
        let waiting = QUEUE.lock().map(|q| !q.is_empty()).unwrap_or(false);
        if !waiting || DRAWING.swap(true, Ordering::SeqCst) {
            break;
        }
    });
}

/// 次に描く写真（鍵はすぐ外す。描いているあいだも頼めるように）
fn next_shot() -> Option<Shot> {
    QUEUE.lock().ok()?.pop_front()
}

/// 写真のフォルダにある、その日（YYYYMMDD）の写真の数
fn taken_on(dir: &Path, day: &str) -> usize {
    std::fs::read_dir(dir)
        .map(|entries| {
            entries
                .flatten()
                .filter(|e| {
                    let name = e.file_name().to_string_lossy().to_string();
                    name.starts_with(day) && name.ends_with(".png")
                })
                .count()
        })
        .unwrap_or(0)
}

/// ファイル名に使う、キャラの名前
fn file_id(owner: Owner) -> &'static str {
    match owner {
        Owner::Nemu => "nemu",
        Owner::Nelka => "nelka",
    }
}

/// Codex に渡す頼み方
pub fn prompt(shot: &Shot) -> String {
    let who = shot.owner.name();
    let time = shot.at.format("%H:%M");
    let scene = match shot.kind {
        Kind::Selfie => format!(
            "{who}の自撮り。スマホを持った腕をのばして撮った角度で、{who}の顔と上半身が写る。\
             そのときの出来事：{}（時刻 {time}、ネムとネルカが住むマンションの家の中）",
            shot.what
        ),
        Kind::Thing => format!(
            "{who}がスマホで撮った写真。{who}自身は写らない（写っても手だけ）。\
             ほかの人も、出来事の文にその人がその場にいると書いてあるときだけ写す（いなければ、物や景色だけ）。\
             そのときの出来事：{}（時刻 {time}）。出来事の中で{who}が見たものを撮る",
            shot.what
        ),
    };
    let tone = match shot.owner {
        Owner::Nemu => "ネムの口調：お調子者の話し言葉、一人称は「ネム」、語尾をときどきのばす",
        Owner::Nelka => "ネルカの口調：やわらかい話し言葉、兄らしく少し世話焼き",
    };
    format!(
        "$imagegen を使って、写真を 1 枚作ってください（組みこみの画像生成の道具を使う。API キーや別のスクリプトは使わない）。\n\n\
         どんな写真か：{scene}\n\n\
         決まり：\n\
         - 添付の画像は、キャラの設定画（1 枚目がネム、2 枚目がネルカ）。写るキャラの顔・髪・服は設定画にそろえる。\
         ネムの目はぐるぐる目でなく、ふつうのぱっちりした目にする\n\
         - 絵柄は設定画と同じアニメ調のイラスト。構図はスマホで撮った写真のように、縦長（2:3）\n\
         - 文字・ロゴ・透かし・吹き出しは入れない\n\
         - できた画像は、いまの作業フォルダに photo.png という名前で保存する\n\
         - 最後の返事は、この写真を LINE のグループに送るときに{who}が添えるひとことだけを書く（20 字くらい、{tone}。かっこや説明は付けない）"
    )
}

/// Codex が答えたひとことを、写真に添える 1 行にする（なければ None）
pub fn caption_of(answer: &str) -> Option<String> {
    let line = answer.lines().map(str::trim).rfind(|l| !l.is_empty())?;
    let line = line.trim_matches(['「', '」', '"', '“', '”']).trim();
    if line.is_empty() || line.contains("photo.png") {
        return None;
    }
    Some(line.chars().take(CAPTION_CHARS).collect())
}

/// Codex の画像生成で 1 枚描く。写真のファイル名と、添えるひとことを返す
fn draw(shot: &Shot) -> Option<(String, Option<String>)> {
    let exe = crate::cli::Brain::Codex.find()?;
    let dir = folder().ok()?;
    let work = dir.join("work");
    let _ = std::fs::remove_dir_all(&work);
    std::fs::create_dir_all(&work).ok()?;
    let refs = [("nemu.jpg", REF_NEMU), ("nelka.jpg", REF_NELKA)].map(|(name, bytes)| {
        let path = work.join(name);
        let _ = std::fs::write(&path, bytes);
        path
    });
    let out_file = work.join("answer.txt");
    let started = SystemTime::now();
    let mut child = crate::chrome::hidden(Command::new(exe))
        .args(["exec", "--skip-git-repo-check", "--sandbox", "workspace-write", "-o"])
        .arg(&out_file)
        .arg("-i")
        .arg(&refs[0])
        .arg("-i")
        .arg(&refs[1])
        .args(["--", "-"])
        .current_dir(&work)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    {
        use std::io::Write;
        child.stdin.take()?.write_all(prompt(shot).as_bytes()).ok()?;
    }
    let clock = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if clock.elapsed() > TIMEOUT => {
                crate::ai::kill_tree(&mut child);
                return None;
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(500)),
            Err(_) => return None,
        }
    }
    let made = work.join("photo.png");
    let made = if made.is_file() { made } else { newest_generated(started)? };
    let name = format!("{}-{}.png", Local::now().format("%Y%m%d-%H%M%S"), file_id(shot.owner));
    std::fs::copy(&made, dir.join(&name)).ok()?;
    let caption = std::fs::read_to_string(&out_file).ok().as_deref().and_then(caption_of);
    let _ = std::fs::remove_dir_all(&work);
    Some((name, caption))
}

/// Codex が描いた絵の置き場所（`$CODEX_HOME/generated_images/<会話>/`）から、`since` より新しいいちばん新しい PNG
fn newest_generated(since: SystemTime) -> Option<PathBuf> {
    let home = std::env::var_os("CODEX_HOME")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")).map(|h| PathBuf::from(h).join(".codex")))?;
    let mut best: Option<(SystemTime, PathBuf)> = None;
    let mut dirs = vec![home.join("generated_images")];
    while let Some(dir) = dirs.pop() {
        for entry in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
            let path = entry.path();
            if path.is_dir() {
                dirs.push(path);
                continue;
            }
            let Ok(modified) = entry.metadata().and_then(|m| m.modified()) else { continue };
            let png = path.extension().is_some_and(|e| e.eq_ignore_ascii_case("png"));
            if png && modified >= since && best.as_ref().is_none_or(|(t, _)| modified > *t) {
                best = Some((modified, path));
            }
        }
    }
    best.map(|(_, path)| path)
}

/// チャットの画面が写真を出すために読む（`data:image/…;base64,…`）。名前は写真のフォルダの中のファイル名だけ
#[tauri::command]
pub fn chat_photo(name: String) -> Result<String, String> {
    use base64::Engine;
    let path = photo_path(&name)?;
    let bytes = std::fs::read(&path).map_err(|e| format!("写真を読めなかった: {e}"))?;
    Ok(format!("data:{};base64,{}", mime_of(&name), base64::engine::general_purpose::STANDARD.encode(bytes)))
}

/// 使う人が添付した写真の大きさの上限（画面で 1600px の JPEG に縮めてから送るので、ふつうは 1MB もない）
const ATTACH_MAX: usize = 15 * 1024 * 1024;

/// 使う人がチャットに添付した写真（`data:image/…;base64,…`）を写真のフォルダに置いて、名前を返す
#[tauri::command]
pub fn chat_attach(data: String) -> Result<String, String> {
    use base64::Engine;
    let (head, body) = data.split_once(',').ok_or("写真の形が正しくない")?;
    let ext = match head {
        "data:image/png;base64" => "png",
        "data:image/jpeg;base64" => "jpg",
        "data:image/webp;base64" => "webp",
        "data:image/gif;base64" => "gif",
        _ => return Err("送れるのは PNG・JPEG・WebP・GIF の写真だけだよ".into()),
    };
    let bytes = base64::engine::general_purpose::STANDARD.decode(body).map_err(|e| format!("写真を読めなかった: {e}"))?;
    if bytes.len() > ATTACH_MAX {
        return Err("写真が大きすぎるよ（15MB まで）".into());
    }
    static COUNT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let n = COUNT.fetch_add(1, Ordering::SeqCst);
    let name = format!("user-{}-{n}.{ext}", Local::now().format("%Y%m%d-%H%M%S"));
    std::fs::write(folder()?.join(&name), bytes).map_err(|e| format!("写真を置けなかった: {e}"))?;
    Ok(name)
}

/// ことばに入れる写真の印（頭脳には、この印のところの画像を一緒に渡す）
pub fn mark(name: &str) -> String {
    format!("{MARK_OPEN}{name}{MARK_CLOSE}")
}

const MARK_OPEN: &str = "［写真：";
const MARK_CLOSE: char = '］';

/// ことばの中の写真の印から、写真のファイル（あるものだけ、重ねない）
pub fn attached(text: &str) -> Vec<PathBuf> {
    let mut found = Vec::new();
    for name in marked_names(text) {
        if let Ok(path) = photo_path(name) {
            if path.is_file() && !found.contains(&path) {
                found.push(path);
            }
        }
    }
    found
}

/// ことばの中の写真の印の名前
fn marked_names(text: &str) -> Vec<&str> {
    text.split(MARK_OPEN).skip(1).filter_map(|rest| rest.split_once(MARK_CLOSE).map(|(name, _)| name.trim())).collect()
}

/// 写真の種類（ファイル名の拡張子から）
pub fn mime_of(name: &str) -> &'static str {
    let lower = name.to_ascii_lowercase();
    if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
        "image/jpeg"
    } else if lower.ends_with(".webp") {
        "image/webp"
    } else if lower.ends_with(".gif") {
        "image/gif"
    } else {
        "image/png"
    }
}

/// 写真を押したとき：Windows の写真のアプリで開く
#[tauri::command]
pub fn chat_open_photo(name: String) -> Result<(), String> {
    let path = photo_path(&name)?;
    #[cfg(windows)]
    std::process::Command::new("explorer.exe").arg(&path).spawn().map_err(|e| format!("写真を開けなかった: {e}"))?;
    let _ = path;
    Ok(())
}

/// 写真のフォルダの中のファイル名だけを受け付ける（ほかの場所を読ませない）
fn photo_path(name: &str) -> Result<PathBuf, String> {
    let lower = name.to_ascii_lowercase();
    let image = [".png", ".jpg", ".jpeg", ".webp", ".gif"].iter().any(|ext| lower.ends_with(ext));
    let plain = image
        && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.')
        && !name.contains("..")
        && !name.starts_with('.');
    if !plain {
        return Err("写真の名前が正しくない".to_string());
    }
    Ok(folder()?.join(name))
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::NaiveDate;

    fn shot(kind: Kind) -> Shot {
        Shot {
            owner: Owner::Nemu,
            kind,
            what: "ガチャで最高レアが出た".to_string(),
            at: NaiveDate::from_ymd_opt(2026, 12, 10).unwrap().and_hms_opt(22, 5, 0).unwrap(),
            then: Vec::new(),
            instead: Vec::new(),
        }
    }

    #[test]
    fn prompt_says_what_and_where_to_save() {
        let p = prompt(&shot(Kind::Selfie));
        assert!(p.contains("$imagegen") && p.contains("ネムの自撮り") && p.contains("ガチャで最高レアが出た"));
        assert!(p.contains("22:05") && p.contains("photo.png") && p.contains("ぐるぐる目でなく"));
        assert!(prompt(&shot(Kind::Thing)).contains("ネム自身は写らない"));
    }

    #[test]
    fn caption_is_the_last_line() {
        assert_eq!(caption_of("保存しました。\n\n「やっと出た〜！」\n").as_deref(), Some("やっと出た〜！"));
        assert_eq!(caption_of("photo.png に保存した"), None);
        assert_eq!(caption_of("  \n"), None);
        assert_eq!(caption_of(&"あ".repeat(60)).map(|c| c.chars().count()), Some(CAPTION_CHARS));
    }

    #[test]
    fn only_plain_names_are_read() {
        for bad in ["", "../x.png", "a/b.png", "a\\b.png", "x.txt", "C:x.png", ".png"] {
            assert!(photo_path(bad).is_err(), "{bad}");
        }
        assert!(photo_path("20261210-220500-nemu.png").is_ok() && photo_path("user-20261210-1-0.jpg").is_ok());
    }

    #[test]
    fn marks_in_the_words() {
        let text = format!("見て！{}\nこれも{}{}", mark("a.png"), mark("b.jpg"), mark("a.png"));
        assert_eq!(marked_names(&text), vec!["a.png", "b.jpg", "a.png"]);
        assert!(marked_names("［写真：とじてない").is_empty());
        assert_eq!(mime_of("x.JPG"), "image/jpeg");
        // ない写真は渡さない
        assert!(attached(&mark("nothing-here-12345.png")).is_empty());
    }

    #[test]
    fn attach_saves_and_reads_back() {
        // テストでは、写真のフォルダは一時フォルダの下（folder::root の既定か、eval が決めた場所）
        let name = chat_attach("data:image/png;base64,iVBORw0KGgo=".to_string()).unwrap();
        assert!(name.starts_with("user-") && name.ends_with(".png"));
        assert_eq!(attached(&mark(&name)).len(), 1);
        assert!(chat_photo(name.clone()).unwrap().starts_with("data:image/png;base64,iVBOR"));
        assert!(chat_attach("data:text/plain;base64,aGk=".to_string()).is_err());
        let _ = std::fs::remove_file(folder().unwrap().join(&name));
    }

    #[test]
    fn counts_the_photos_of_the_day() {
        let dir = std::env::temp_dir().join(format!("nemu-photo-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        for name in ["20261210-1-nemu.png", "20261210-2-nelka.png", "20261209-1-nemu.png", "20261210-x.txt"] {
            std::fs::write(dir.join(name), b"").unwrap();
        }
        assert_eq!(taken_on(&dir, "20261210"), 2);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
