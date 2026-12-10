//! AI に任せた作業（頼みごと）と、頭の「！」の知らせを、NEMU. を終了しても残す（外部監査の 差1・⑫）。
//!
//! - 任せた作業は 1 件ずつ、NEMU. 専用フォルダの `tasks.json` に残す（頼んだ文・頭脳・状態・最後にしたこと・結果）
//! - 作業中のまま NEMU. が終わったら、次の起動で「途中で終わった」にして「！」で知らせ、クリックされたら続けるかを聞く。
//!   聞かずには続けない（送信や購入がもう済んでいたら二重になるため。こうのすけの選んだ形）
//! - 「！」は 1 枠ではなく、残る順番待ち（キュー）。読まないうちに終了しても、次の起動でまた出る。クリックごとに古いものから 1 件話す
//! - チャットの画面の上に、終わっていない作業と、止める・続ける・AI に戻す・自分でやるのボタンを出す（`app/src/tasks.ts`）

use std::path::PathBuf;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};

use crate::cli::{Brain, Setup};
use crate::messages::{send_to_body, BodyCommand};

/// 残しておく作業の数（古いものから消す）
const KEEP: usize = 30;
/// 読んでいない「！」がこれだけたまったら、ルーティンは足さない（席を外しているあいだに、見回りの知らせが積もらないように）
pub const NOTICE_LIMIT: usize = 3;

/// 作業の状態
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TaskState {
    /// AI が操作している
    Working,
    /// できた
    Done,
    /// うまくいかなかった（エラー・時間切れ）
    Trouble,
    /// AI が答えを返したが、頼まれたことが全部できたかを書かなかった（#373。できたとはみなさない）
    Unconfirmed,
    /// 1 回しかできない操作の手前などで、使う人の判断を待って止めた
    NeedsAnswer,
    /// 使う人が止めた
    Stopped,
    /// 使う人が引き取った（作業中の画面を押した・「自分でやる」）
    TakenOver,
    /// 作業中に NEMU. が終わった（落ちた・終了した）
    Interrupted,
}

/// 会話から独立して進める依頼の条件と、受け取った順の追加指示。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Session {
    pub brief: String,
    pub updates: Vec<String>,
}

impl Session {
    pub fn prompt(&self, ask: &str, delivered: usize) -> String {
        format!("依頼原文：{ask}\n引き継いだ条件：{}\n追加指示（後の指示を優先）：\n{}\n各工程の区切り・外部への変更の直前・完了前に task_checkpoint を呼び、追加指示を反映する。",
            self.brief, self.updates[..delivered.min(self.updates.len())].join("\n"))
    }
}

/// 任せた作業 1 件
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub id: u64,
    /// 頼まれたこと
    pub ask: String,
    pub brain: Brain,
    #[serde(default)]
    setup: Option<Setup>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    session: Option<Session>,
    pub state: TaskState,
    /// 始めた・変わったとき（UNIX 秒）
    pub started: u64,
    pub updated: u64,
    /// 最後にした操作（続けるときに AI に渡す）
    #[serde(default)]
    pub last_step: String,
    /// AI の答え・エラー
    #[serde(default)]
    pub result: String,
    /// チャットの画面の一覧から消した
    #[serde(default)]
    pub closed: bool,
}

impl Task {
    pub fn session_prompt(&self, delivered: usize) -> String {
        self.session.as_ref().map_or_else(|| self.ask.clone(), |s| s.prompt(&self.ask, delivered))
    }
}

/// 頭の「！」の知らせ 1 件
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Notice {
    /// クリックされたら話すこと
    pub text: String,
    /// 途中で終わった作業の知らせなら、その作業（クリックされたら続けるかを聞く）
    #[serde(default)]
    pub resume: Option<u64>,
    /// もうチャットの記録にある（クリックされても記録には足さない。`notify_in_chat`）
    #[serde(default)]
    pub in_chat: bool,
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Book {
    next_id: u64,
    tasks: Vec<Task>,
    notices: Vec<Notice>,
    /// 操作している途中に忘れたことば。その作業が終わったら、作業の記録ごと消す（落ちても次の起動で消す）
    #[serde(default)]
    forget_later: Vec<String>,
    /// いま AI が操作している作業
    #[serde(skip)]
    current: Option<u64>,
    #[serde(skip)]
    accepting_updates: bool,
}

static BOOK: Mutex<Option<Book>> = Mutex::new(None);

fn file() -> Result<PathBuf, String> {
    let root = crate::folder::root();
    std::fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    Ok(root.join("tasks.json"))
}

fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// 帳面を読んで（まだなら）、`f` で変え、保存する。保存できなくても、この起動のあいだは覚えている
fn with<T>(f: impl FnOnce(&mut Book) -> T) -> T {
    let mut guard = BOOK.lock().unwrap_or_else(|e| e.into_inner());
    let book = guard.get_or_insert_with(|| {
        file()
            .ok()
            .and_then(|f| std::fs::read_to_string(f).ok())
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_default()
    });
    let out = f(book);
    if let Err(e) = save(book) {
        eprintln!("作業の記録を保存できなかった: {e}");
    }
    out
}

/// 一時ファイルに書いてから置きかえる（書いている途中で落ちても、前の記録が残る）
fn save(book: &Book) -> Result<(), String> {
    let path = file()?;
    let text = serde_json::to_string_pretty(book).map_err(|e| e.to_string())?;
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &path).map_err(|e| e.to_string())
}

/// 起動したときに呼ぶ：作業中のまま終わった作業を「途中で終わった」にし、知らせが残っていれば「！」を出す
pub fn start(app: &AppHandle) {
    let notices = with(|book| {
        let left = mark_interrupted(book);
        let words = std::mem::take(&mut book.forget_later);
        if words.is_empty() { left } else { forget_in(book, &words).1 }
    });
    if notices > 0 {
        send_to_body(app, BodyCommand::Notice { on: true });
    }
}

/// 作業中の作業を「途中で終わった」にして、続けるかを聞く知らせを足す。知らせの数を返す
fn mark_interrupted(book: &mut Book) -> usize {
    let at = now();
    for task in book.tasks.iter_mut().filter(|t| t.state == TaskState::Working) {
        task.state = TaskState::Interrupted;
        task.updated = at;
        book.notices.push(Notice {
            text: format!("前に頼まれた「{}」が、途中で止まったままだよ。続ける？", clip(&task.ask, 40)),
            resume: Some(task.id),
            in_chat: false,
        });
    }
    book.notices.len()
}

/// 任せた作業を記録し、番号を返す
pub fn begin(app: &AppHandle, ask: &str, brain: Brain, setup: Setup, session: Option<Session>) -> u64 {
    let id = with(|book| {
        book.next_id += 1;
        let id = book.next_id;
        let at = now();
        book.accepting_updates = session.is_some();
        book.tasks.push(Task {
            session,
            id,
            ask: ask.to_string(),
            brain,
            setup: Some(setup),
            state: TaskState::Working,
            started: at,
            updated: at,
            last_step: String::new(),
            result: String::new(),
            closed: false,
        });
        let extra = book.tasks.len().saturating_sub(KEEP);
        book.tasks.drain(..extra);
        book.current = Some(id);
        id
    });
    changed(app);
    id
}

#[derive(Clone, Copy)]
pub enum Delivery {
    Checkpoint,
    Finishing,
    Aborted,
}

impl Book {
    fn active_task_mut(&mut self, id: u64) -> Result<&mut Task, String> {
        if self.current != Some(id) {
            return Err(format!("作業 #{id} は実行中ではない"));
        }
        self.tasks.iter_mut().find(|t| t.id == id).ok_or_else(|| "作業が見つからない".into())
    }

    fn revise(&mut self, id: u64, instruction: &str) -> Result<(), String> {
        if !self.accepting_updates || instruction.trim().is_empty() {
            return Err("追加指示を受け付けられない".into());
        }
        let task = self.active_task_mut(id)?;
        let session = task.session.as_mut().ok_or("この作業は追加指示を受け付けない")?;
        session.updates.push(instruction.trim().to_string());
        task.updated = now();
        Ok(())
    }

    // 終了時の未配達確認と受付終了を同じロック内で行う。
    fn take_updates(&mut self, id: u64, seen: &mut usize, delivery: Delivery) -> Option<String> {
        let session = self.active_task_mut(id).ok()?.session.as_ref()?;
        let updates = session.updates.get(*seen..)?;
        let pending = (!updates.is_empty()).then(|| updates.join("\n"));
        *seen = session.updates.len();
        if matches!(delivery, Delivery::Aborted) || (matches!(delivery, Delivery::Finishing) && pending.is_none()) {
            self.accepting_updates = false;
        }
        pending
    }
}

pub fn revise(id: u64, instruction: &str) -> Result<(), String> {
    with(|book| book.revise(id, instruction))
}

pub fn take_updates(id: u64, seen: &mut usize, delivery: Delivery) -> Option<String> {
    BOOK.lock().unwrap_or_else(|e| e.into_inner()).as_mut()?.take_updates(id, seen, delivery)
}

pub fn progress(app: &AppHandle, text: &str) {
    step(text);
    changed(app);
}

/// いま操作している作業の、最後にした操作を残す（続けるときに AI に渡す）
pub fn step(text: &str) {
    with(|book| {
        let Some(id) = book.current else { return };
        if let Some(task) = book.tasks.iter_mut().find(|t| t.id == id) {
            task.last_step = clip(text, 200);
            task.updated = now();
        }
    });
}

/// 作業が終わった。操作している途中に忘れてと言われていたら、その作業の記録を消して true を返す
/// （呼んだ側は、答えを「！」やチャットの記録に残さない）
pub fn finish(app: &AppHandle, id: u64, state: TaskState, result: &str) -> bool {
    let forgotten = with(|book| {
        if book.current == Some(id) {
            book.current = None;
        }
        if let Some(task) = book.tasks.iter_mut().find(|t| t.id == id) {
            task.state = state;
            task.result = if task.session.is_some() { result.to_string() } else { clip(result, 400) };
            task.updated = now();
        }
        let words = std::mem::take(&mut book.forget_later);
        let had = book.tasks.iter().any(|t| t.id == id);
        let (removed, left) = if words.is_empty() { (false, book.notices.len()) } else { forget_in(book, &words) };
        (had && !book.tasks.iter().any(|t| t.id == id), removed && left == 0)
    });
    let (forgotten, no_notice) = forgotten;
    if no_notice {
        send_to_body(app, BodyCommand::Notice { on: false });
    }
    changed(app);
    forgotten
}

/// 「！」の知らせを足す
pub fn notify(app: &AppHandle, text: &str) {
    with(|book| {
        book.notices.push(Notice { text: text.to_string(), resume: None, in_chat: false });
    });
    send_to_body(app, BodyCommand::Notice { on: true });
}

/// 「！」の知らせを足す。ことばはもうチャットの記録にあるので、クリックされたら話すだけにする（#373）
pub fn notify_in_chat(app: &AppHandle, text: &str) {
    with(|book| {
        book.notices.push(Notice { text: text.to_string(), resume: None, in_chat: true });
    });
    send_to_body(app, BodyCommand::Notice { on: true });
}

/// 読んでいない「！」の数
pub fn unread() -> usize {
    with(|book| book.notices.len())
}

/// いちばん古い「！」を取り出す。残りがなければ「！」を消す
pub fn take_notice(app: &AppHandle) -> Option<Notice> {
    let (notice, left) = with(|book| {
        let notice = (!book.notices.is_empty()).then(|| book.notices.remove(0));
        (notice, book.notices.len())
    });
    if notice.is_some() && left == 0 {
        send_to_body(app, BodyCommand::Notice { on: false });
    }
    notice
}

/// 忘れたことばが入っている作業の記録と「！」の知らせを消す（外部監査⑬。`memory/` の `forget_matching` と
/// `chat/` の `forgot` から呼ぶ）。いま AI が操作している作業は、続きの記録に使うので、終わってから消す（`finish`）
pub fn forget(app: &AppHandle, words: &[String]) {
    let (removed, left) = with(|book| forget_in(book, words));
    if !removed {
        return;
    }
    if left == 0 {
        send_to_body(app, BodyCommand::Notice { on: false });
    }
    changed(app);
}

/// 消したものがあったかと、残った知らせの数
fn forget_in(book: &mut Book, words: &[String]) -> (bool, usize) {
    let has = |text: &str| words.iter().any(|w| !w.is_empty() && text.contains(w.as_str()));
    let matches = |task: &Task| has(&task.ask) || has(&task.last_step) || has(&task.result)
        || task.session.as_ref().is_some_and(|s| has(&s.brief) || s.updates.iter().any(|u| has(u)));
    let current = book.current;
    if let Some(task) = book.tasks.iter().find(|t| Some(t.id) == current) {
        if matches(task) {
            book.forget_later.extend(words.iter().cloned());
        }
    }
    let before = (book.tasks.len(), book.notices.len());
    book.tasks
        .retain(|t| Some(t.id) == current || !matches(t));
    let kept: Vec<u64> = book.tasks.iter().map(|t| t.id).collect();
    book.notices
        .retain(|n| !has(&n.text) && n.resume.is_none_or(|id| kept.contains(&id)));
    let removed = before != (book.tasks.len(), book.notices.len());
    (removed, book.notices.len())
}

/// 作業 1 件
pub fn get(id: u64) -> Option<Task> {
    with(|book| book.tasks.iter().find(|t| t.id == id).cloned())
}

/// 作業の状態を変える（自分でやる・一覧から消す）
fn update(app: &AppHandle, id: u64, f: impl FnOnce(&mut Task)) -> Result<(), String> {
    with(|book| {
        let task = book.tasks.iter_mut().find(|t| t.id == id).ok_or("その作業は見つからない")?;
        f(task);
        task.updated = now();
        // 続けるかを聞く知らせが残っていれば、もう聞かない
        book.notices.retain(|n| n.resume != Some(id));
        Ok::<(), String>(())
    })?;
    if unread() == 0 {
        send_to_body(app, BodyCommand::Notice { on: false });
    }
    changed(app);
    Ok(())
}

/// チャットの画面に、作業の一覧が変わったと知らせる
fn changed(app: &AppHandle) {
    let _ = app.emit_to("settings", "tasks-changed", ());
}

/// 続けるときに AI に渡す頼みごと
pub fn resume_prompt(task: &Task) -> String {
    let last = if task.last_step.is_empty() { "まだ何もしていない".to_string() } else { task.last_step.clone() };
    format!(
        "前に頼まれた作業の続き。前回は途中で止まった（最後にしたこと：{last}）。\
         最初に list_windows と read_screen で画面を読み直し、もう済んでいること（送信・購入・投稿など）はくり返さず、続きからやる。\
         済んでいるか分からない取り消せない操作は、やらずに答えでそう伝える。\n頼みごと：{}",
        task.ask
    )
}

fn clip(text: &str, max: usize) -> String {
    let text = text.trim();
    if text.chars().count() <= max {
        return text.to_string();
    }
    let mut out: String = text.chars().take(max).collect();
    out.push('…');
    out
}

/// 作業の状態を、頭脳に伝えることばで
fn state_word(state: &TaskState) -> &'static str {
    match state {
        TaskState::Working => "作業中",
        TaskState::Done => "できた",
        TaskState::Trouble => "うまくいかなかった",
        TaskState::Unconfirmed => "終わったが、できたか分からない",
        TaskState::NeedsAnswer => "使う人の判断待ちで止めた",
        TaskState::Stopped => "使う人が止めた",
        TaskState::TakenOver => "使う人が引き取った",
        TaskState::Interrupted => "途中で止まった（NEMU. が終わったため）",
    }
}

/// 最近の作業のいまの状態（新しい順に `limit` 件、1 件 1 行）。ルーティンのひとことで、終わった作業を「途中」と言わないように渡す（#392）
pub fn recent_states(limit: usize) -> Vec<String> {
    with(|book| {
        book.tasks
            .iter()
            .rev()
            .take(limit)
            .map(|t| format!("#{} {}：{}", t.id, state_word(&t.state), clip(&t.ask, 40)))
            .collect()
    })
}

/// チャットの画面に出す作業（閉じていないもの、新しい順に 5 件まで）
#[tauri::command]
pub fn tasks_list() -> Vec<Task> {
    with(|book| book.tasks.iter().rev().filter(|t| !t.closed).take(5).cloned().collect())
}

/// 「続ける」「AI に戻す」：同じ頼みごとを、もう一度 AI に任せる。途中で終わったものは続きから
#[tauri::command]
pub fn task_again(app: AppHandle, id: u64) -> Result<(), String> {
    let task = get(id).ok_or("その作業は見つからない")?;
    if crate::ai::is_running() {
        return Err("いまほかの操作をしているところだよ。終わってからもう一度押してね".into());
    }
    let ask = if task.state == TaskState::Interrupted || task.session.is_some() { resume_prompt(&task) } else { task.ask.clone() };
    if crate::ai::start_work(&app, task.brain, task.setup.unwrap_or_else(|| task.brain.default_setup()), &ask, &task.ask, crate::ai::Report::Notice, task.session).is_none() {
        return Err("いまほかの操作をしているところだよ".into());
    }
    update(&app, id, |t| t.closed = true)
}

/// 「自分でやる」：AI には戻さない
#[tauri::command]
pub fn task_mine(app: AppHandle, id: u64) -> Result<(), String> {
    update(&app, id, |t| {
        if t.state != TaskState::Done {
            t.state = TaskState::TakenOver;
        }
    })
}

/// 一覧から消す
#[tauri::command]
pub fn task_close(app: AppHandle, id: u64) -> Result<(), String> {
    update(&app, id, |t| t.closed = true)
}

/// いま AI が操作している作業を止める
#[tauri::command]
pub fn task_stop(id: u64) -> Result<(), String> {
    with(|book| {
        book.active_task_mut(id)?;
        book.accepting_updates = false;
        crate::ai::stop();
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn task(id: u64, state: TaskState) -> Task {
        Task {
            id,
            ask: format!("頼みごと{id}"),
            brain: Brain::Claude,
            setup: None,
            session: None,
            state,
            started: 0,
            updated: 0,
            last_step: String::new(),
            result: String::new(),
            closed: false,
        }
    }

    #[test]
    fn old_tasks_resume_with_defaults_and_new_tasks_retain_their_selection() {
        let mut data = serde_json::to_value(task(1, TaskState::Interrupted)).unwrap();
        data.as_object_mut().unwrap().remove("setup");
        let old: Task = serde_json::from_value(data).unwrap();
        assert_eq!(old.setup.unwrap_or_else(|| old.brain.default_setup()), Brain::Claude.default_setup());
        let mut saved = task(2, TaskState::Interrupted);
        let setup = Setup { model: Some("sonnet".into()), effort: None };
        saved.setup = Some(setup.clone());
        let restored: Task = serde_json::from_slice(&serde_json::to_vec(&saved).unwrap()).unwrap();
        assert_eq!(restored.setup, Some(setup));
    }

    /// 忘れたことばが入った作業と知らせを消し、その作業を続けるかの知らせも消す。いま操作している作業は残す
    #[test]
    fn forgets_tasks_and_notices_with_the_words() {
        let mut secret = task(1, TaskState::Interrupted);
        secret.ask = "ひみつの店を予約して".into();
        let mut working = task(3, TaskState::Working);
        working.last_step = "ひみつの店のページを開いた".into();
        let mut book = Book {
            next_id: 3,
            tasks: vec![secret, task(2, TaskState::Done), working],
            notices: vec![
                Notice { text: "続ける？".into(), resume: Some(1), in_chat: false },
                Notice { text: "ひみつの話".into(), resume: None, in_chat: false },
                Notice { text: "できたよ".into(), resume: None, in_chat: false },
            ],
            forget_later: Vec::new(),
            current: Some(3),
            accepting_updates: false,
        };
        let (removed, left) = forget_in(&mut book, &["ひみつ".to_string()]);
        assert_eq!(book.forget_later, vec!["ひみつ".to_string()]);
        assert!(removed);
        assert_eq!(book.tasks.iter().map(|t| t.id).collect::<Vec<_>>(), vec![2, 3]);
        assert_eq!(left, 1);
        assert_eq!(book.notices[0].text, "できたよ");
        assert_eq!(forget_in(&mut book, &["ない言葉".to_string()]), (false, 1));
        // 操作していた作業は、終わったところで消す（`finish` と同じ手順）
        book.current = None;
        let words = std::mem::take(&mut book.forget_later);
        forget_in(&mut book, &words);
        assert_eq!(book.tasks.iter().map(|t| t.id).collect::<Vec<_>>(), vec![2]);
        assert!(book.forget_later.is_empty());
    }

    /// 作業中のまま終わった作業だけを「途中で終わった」にして、続けるかを聞く
    #[test]
    fn marks_only_working_tasks_as_interrupted() {
        let mut book = Book {
            tasks: vec![task(1, TaskState::Done), task(2, TaskState::Working), task(3, TaskState::Stopped)],
            notices: vec![Notice { text: "前の知らせ".into(), resume: None, in_chat: false }],
            ..Book::default()
        };
        assert_eq!(mark_interrupted(&mut book), 2);
        let states: Vec<_> = book.tasks.iter().map(|t| t.state).collect();
        assert_eq!(states, [TaskState::Done, TaskState::Interrupted, TaskState::Stopped]);
        // 前からある知らせが先に残り、続けるかの知らせはそのあと
        assert_eq!(book.notices[0].resume, None);
        assert_eq!(book.notices[1].resume, Some(2));
        // もう一度起動しても、二重に聞かない
        assert_eq!(mark_interrupted(&mut book), 2);
    }

    /// 保存した形から読み直せる（終了しても知らせと作業が残る）
    #[test]
    fn survives_a_round_trip() {
        let book = Book {
            next_id: 2,
            tasks: vec![task(2, TaskState::Working)],
            notices: vec![Notice { text: "できたよ".into(), resume: None, in_chat: false }],
            forget_later: Vec::new(),
            current: Some(2),
            accepting_updates: false,
        };
        let text = serde_json::to_string(&book).unwrap();
        let back: Book = serde_json::from_str(&text).unwrap();
        assert_eq!(back.next_id, 2);
        assert_eq!(back.tasks[0].state, TaskState::Working);
        assert_eq!(back.notices[0].text, "できたよ");
        assert_eq!(back.current, None);
    }

    #[test]
    fn session_updates_are_scoped_ordered_and_closed_atomically() {
        let mut t = task(7, TaskState::Working);
        t.session = Some(Session { brief: "条件".into(), updates: vec![] });
        let mut book = Book { current: Some(7), accepting_updates: true, tasks: vec![t], ..Book::default() };
        assert!(book.revise(8, "別の作業").is_err());
        book.revise(7, "一つ目").unwrap();
        book.revise(7, "二つ目").unwrap();
        let mut seen = 0;
        assert_eq!(book.take_updates(7, &mut seen, Delivery::Finishing).as_deref(), Some("一つ目\n二つ目"));
        assert!(book.accepting_updates);
        assert!(book.tasks[0].session_prompt(1).contains("一つ目"));
        assert!(!book.tasks[0].session_prompt(1).contains("二つ目"));
        let restored: Book = serde_json::from_slice(&serde_json::to_vec(&book).unwrap()).unwrap();
        assert!(restored.tasks[0].session.as_ref().unwrap().prompt("原文", seen).contains("一つ目\n二つ目"));
        assert_eq!(book.take_updates(7, &mut seen, Delivery::Finishing), None);
        assert!(book.revise(7, "終了後").is_err());
        book.accepting_updates = true;
        book.revise(7, "失敗直前").unwrap();
        assert_eq!(book.take_updates(7, &mut seen, Delivery::Aborted).as_deref(), Some("失敗直前"));
        assert!(book.revise(7, "失敗後").is_err());
    }

    #[test]
    fn resume_prompt_says_what_was_done() {
        let mut t = task(1, TaskState::Interrupted);
        t.last_step = "click 送信".into();
        let prompt = resume_prompt(&t);
        assert!(prompt.contains("click 送信"));
        assert!(prompt.contains("頼みごと1"));
    }
}
