//! AI の CLI（`claude -p`・`codex exec`）を起動し、頼みごとの文を渡し、終わったら答えを受け取る

use std::fs::File;
use std::io::Write;
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::time::Duration;

use crate::chrome::hidden;
use crate::cli::Brain;

/// AI に渡す頼み方
fn prompt(task: &str) -> String {
    format!(
        "あなたは NEMU.。使う人のデスクトップに住んでいるキャラクターで、使う人のかわりにパソコンを操作する。\n\
         画面の操作（ウィンドウを選ぶ・押す・文字を入れる・キーを押す・スクロール・アプリやファイルを開く）は、nemu の道具（list_windows・open_app・read_screen・see・click・click_at・type_text・type_here・press_key・scroll・find_files・open_files）で行う。NEMU. がその操作を体で演じて使う人に見せるので、画面でできることはシェルで済ませない。\n\
         調べもの・ファイルの準備のような画面のいらないことには、シェルやコネクタなど、ほかの道具も使ってよい。\n\
         \n\
         やること：{task}\n\
         \n\
         進め方：\n\
         - スタートから操作するよう頼まれたときは、最初に click_start でタスクバーのスタートボタンを押す。スタートメニューでアプリ名を type_here で打ち、検索結果のアプリをクリックする。開いたブラウザは list_windows と read_screen で選ぶ。\n\
         - それ以外は、最初に list_windows で開いているウィンドウを見て、やることに合うアプリのウィンドウを選び、read_screen の window に番号を入れて読む。\n\
         - やることに名前が出てくるアプリ（MusicBee・メモ帳など）は、そのアプリを使う。一覧になければ open_app で開く。\n\
         - Web のページを見る・操作するときは、一覧に「ふだんの Chrome」のタブがあれば、そちらを使う（使う人がログインしたままなので、ログインが要るサイトもそのまま使える）。開いているタブがやることに合えばそのタブを、合わなければ「新しいタブを開く」を選ぶ。「ふだんの Chrome」がなければ、0 番の NEMU. 専用の Chrome を選ぶ（選ぶと開く）。アプリでできることに Chrome を使わない。\n\
         - 番号を選んで click・type_text・press_key・scroll で1つずつ操作する。どれも操作のあとの画面の一覧を返すので、それを見て次を決める（ふつうは読み直さなくてよい）。\n\
         - read_screen の一覧に、押したいもの・入れたいところが出てこないとき（画面を自分で描くアプリ：音楽プレーヤー・ゲーム・お絵かきアプリなど）は、see でウィンドウの画像を見て、click_at で画像の座標を押し、type_here で文字を入れる。押したあとは see で結果を確かめる。\n\
         - 画面の一覧に押すものがほとんど出てこないアプリ（音楽プレーヤーなど）は、press_key のキーでも操作できる。再生・一時停止・次の曲・前の曲・音量は、メディアキー（play_pause・next_track・prev_track・volume_up・volume_down）で、どのウィンドウからでも効く。\n\
         - 音楽をかける頼みで、曲・アルバム・アーティストの指定がなければ、すぐ press_key の play_pause を押す（いまの曲の続きが流れる）。\n\
         - 曲・アルバム・アーティストの指定があって、画面（一覧と see の画像）で選べないときは、find_files でそのフォルダかファイルを探し、open_files でプレーヤーに渡す。見つからなければ、play_pause で続きを流し、選べなかったことを答えに書く。\n\
         - 音を出すアプリは、画面の一覧の最後に「音：」の行が出る。音楽をかけたら、音が出ているかを確かめてから終わる。出ていなければ play_pause を1回押して、もう一度確かめる（押しすぎると止まるので、何度も押さない）。\n\
         - 探しているものが一覧にないときは、スクロールする前に read_screen で1回だけ読み直す（読み込みが遅れて、一覧にまだ出ていないことがある）。\n\
         - Chrome で検索するときや URL を開くときは、アドレスバー（textbox）に type_text で言葉か URL を入れて submit を true にする。\n\
         - 操作の say に、いまやることを短く（20 文字くらいで）入れると、NEMU. が使う人に言う。\n\
         - 送る・買う・注文する・消す・投稿する・払うなど、取り消せない操作をするときは、click・click_at・type_text・type_here の irreversible を true にする（設定によっては、NEMU. が使う人の OK をもらってから行う。OK が出なかったら、その操作はしない）。\n\
         - 終わったら、結果をやわらかい話し言葉で答える。ファイルをダウンロードしたり作ったりしたら、その場所（フルパス）も書く。できなかったことは、できなかったとはっきり書く。\n\
         - 答えのいちばん最後の行には、頼まれたことが全部できたら「{DONE}」、できなかったことが 1 つでもあれば「{NOT_DONE}」とだけ書く。"
    )
}

/// AI の答えの最後に書いてもらう印（`outcome` で読む）
const DONE: &str = "結果：できた";
const NOT_DONE: &str = "結果：できなかった";

/// AI の答えから、最後の行の「結果：できた／できなかった」を読んで外す。印がなければ、できたとみなす（前の形の答え）
pub(super) fn outcome(answer: &str) -> (bool, String) {
    let trimmed = answer.trim_end();
    let (body, last) = match trimmed.rfind('\n') {
        Some(i) => (&trimmed[..i], trimmed[i + 1..].trim()),
        None => ("", trimmed.trim()),
    };
    let last = last.trim_matches(|c: char| c == '*' || c == '`' || c == '「' || c == '」');
    if last.starts_with(NOT_DONE) {
        (false, body.trim_end().to_string())
    } else if last.starts_with(DONE) {
        (true, body.trim_end().to_string())
    } else {
        (true, trimmed.to_string())
    }
}

/// AI を起動する。頼み方は標準入力で渡す（引数で渡すと、日本語や記号の扱いが Windows で崩れやすいため）
/// `full` はフルアクセスモード：オンなら、どの道具も聞かずに使わせる。オフなら、nemu の道具と読むだけの道具だけ
/// （`claude -p` も `codex exec` も途中で使う人に聞けないので、ほかは使えない）
pub(super) fn launch(brain: Brain, url: &str, task: &str, work: &Path, full: bool) -> Result<Child, String> {
    let out = File::create(work.join("out.txt")).map_err(|e| e.to_string())?;
    let err = File::create(work.join("stderr.txt")).map_err(|e| e.to_string())?;
    let mut command = match brain {
        Brain::Claude => {
            let exe = brain
                .find()
                .ok_or("Claude Code（claude）が見つからない。入れてログインしておいてね")?;
            let config = work.join("mcp.json");
            let json = serde_json::json!({ "mcpServers": { "nemu": { "type": "http", "url": url } } });
            std::fs::write(&config, json.to_string()).map_err(|e| e.to_string())?;
            let mut command = hidden(Command::new(exe));
            // nemu の道具を足す。使う人の MCP 設定と claude.ai のコネクタもそのまま読む（--strict-mcp-config を付けない）
            // 出力は1行ずつの JSON にする。作業が進むたびに out.txt が増えるので、シェルだけで作業していても止まっていないと分かる
            command.args(["-p", "--output-format", "stream-json", "--verbose", "--mcp-config"]);
            command.arg(&config);
            if full {
                command.args(["--permission-mode", "bypassPermissions"]);
            } else {
                // nemu の道具と読むだけの組みこみの道具は、前もって許可しておくので、操作のたびに聞かれない。
                // それ以外（シェル・ファイルの書きこみ・コネクタ）は、黙って断られずに NEMU. の approve を通して、共通の権限判定で決める（`policy.rs`）
                command.args(["--permission-prompt-tool", "mcp__nemu__approve"]);
                command.args([
                    "--allowedTools",
                    "mcp__nemu__list_windows,mcp__nemu__click_start,mcp__nemu__open_app,mcp__nemu__read_screen,mcp__nemu__click,mcp__nemu__type_text,mcp__nemu__press_key,mcp__nemu__scroll,mcp__nemu__find_files,mcp__nemu__open_files,mcp__nemu__see,mcp__nemu__click_at,mcp__nemu__type_here,Read,Glob,Grep,WebSearch,WebFetch",
                ]);
            }
            command
        }
        Brain::Codex => {
            let exe = brain
                .find()
                .ok_or("Codex（codex）が見つからない。入れてログインしておいてね")?;
            let mut command = hidden(Command::new(exe));
            // オフでも、作業フォルダの中の書きこみはチャットの Codex と同じく許す（`codex exec` は途中で使う人に聞けない）
            let sandbox = if full { "danger-full-access" } else { "workspace-write" };
            command.args(["exec", "--skip-git-repo-check", "--sandbox", sandbox, "--color", "never", "--ephemeral"]);
            // 使う人の config.toml（ほかの MCP サーバーなど）もそのまま読む
            // nemu の道具を、操作のたびに聞かずに使えるようにする（値は TOML として読めないので、そのまま文字として入る）
            command.args(["-c", &format!("mcp_servers.nemu.url={url}")]);
            command.args(["-c", "mcp_servers.nemu.default_tools_approval_mode=approve"]);
            command.args(["-c", "mcp_servers.nemu.required=true"]);
            command.arg("-o").arg(work.join("answer.txt"));
            command.arg("-");
            command
        }
    };
    let mut child = command
        .current_dir(crate::folder::work()?)
        .stdin(Stdio::piped())
        .stdout(Stdio::from(out))
        .stderr(Stdio::from(err))
        .spawn()
        .map_err(|e| format!("{} を起動できなかった: {e}", brain.label()))?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(prompt(task).as_bytes())
            .map_err(|e| e.to_string())?;
    }
    Ok(child)
}

/// AI の最後の答え（NEMU. が言う。長さは縛らず、吹き出しには頭だけ出して、全部はチャットに残す）。AI が失敗して終わったら、わけを短く返す（くわしくはログ）
pub(super) fn answer(brain: Brain, task: &str, work: &Path, success: bool) -> Result<String, String> {
    let file = match brain {
        Brain::Claude => work.join("out.txt"),
        Brain::Codex => work.join("answer.txt"),
    };
    let text = std::fs::read_to_string(file).unwrap_or_default();
    let text = match brain {
        Brain::Claude => claude_result(&text),
        Brain::Codex => text,
    };
    let text = text.trim();
    if success && !text.is_empty() {
        return Ok(text.to_string());
    }
    if logged_out(task, work) {
        return Err(format!("{}にログインし直してね", brain.label()));
    }
    Err(format!("{}が途中で止まっちゃった。ログはドキュメント\\NEMU\\logs の nemu-ai-…log", brain.label()))
}

/// Claude Code の stream-json の出力から、最後の答え（`result`）を取り出す
fn claude_result(out: &str) -> String {
    out.lines()
        .rev()
        .filter_map(|line| serde_json::from_str::<serde_json::Value>(line).ok())
        .find(|j| j["type"] == "result")
        .and_then(|j| j["result"].as_str().map(str::to_string))
        .unwrap_or_default()
}

/// ログインが切れて止まったか。AI の出力とエラー出力の最後のほうに、ログインのエラーが出ているかで見る。
/// Codex はエラー出力に頼み方の文（「ログインする…操作はしない」）や道具の結果をそのまま書くので、
/// 頼み方の行は除き、最後のほうだけを見る（ログイン切れなら、道具を呼ぶ前にすぐ止まる）
fn logged_out(task: &str, work: &Path) -> bool {
    let asked = prompt(task);
    let read = |name: &str| std::fs::read_to_string(work.join(name)).unwrap_or_default();
    let text = format!("{}\n{}", read("out.txt"), read("stderr.txt"));
    let lines: Vec<String> = text
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !asked.contains(*l))
        .map(str::to_lowercase)
        .collect();
    let tail = &lines[lines.len().saturating_sub(15)..];
    let words = ["not logged in", "/login", "log in", "login", "unauthorized", "401 ", "ログイン"];
    tail.iter().any(|l| words.iter().any(|w| l.contains(w)))
}

/// AI の CLI の出力（out.txt と stderr.txt）の大きさの合計。増えていれば、AI はまだ作業している
pub(super) fn output_len(work: &Path) -> u64 {
    ["out.txt", "stderr.txt"]
        .iter()
        .filter_map(|name| std::fs::metadata(work.join(name)).ok())
        .map(|m| m.len())
        .sum()
}

/// 前に任せたときの記録と CLI の出力のフォルダ（NEMU. のフォルダの logs と、前の版が置いた %TEMP% の nemu-ai-…）のうち、
/// 7 日より古いものを消す
pub(super) fn remove_old_logs() {
    const KEEP: Duration = Duration::from_secs(7 * 24 * 60 * 60);
    let dirs = [crate::folder::logs().ok(), Some(std::env::temp_dir())];
    let entries = dirs.into_iter().flatten().filter_map(|dir| std::fs::read_dir(dir).ok()).flatten();
    for entry in entries {
        let Ok(entry) = entry else { continue };
        if !entry.file_name().to_string_lossy().starts_with("nemu-ai-") {
            continue;
        }
        let old = entry
            .metadata()
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.elapsed().ok())
            .is_some_and(|age| age > KEEP);
        if old {
            let path = entry.path();
            let _ = if path.is_dir() { std::fs::remove_dir_all(&path) } else { std::fs::remove_file(&path) };
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn claude_result_takes_the_last_result_line() {
        let out = concat!(
            "{\"type\":\"system\",\"subtype\":\"init\"}\n",
            "{\"type\":\"assistant\",\"message\":{\"content\":[{\"type\":\"text\",\"text\":\"途中\"}]}}\n",
            "{\"type\":\"result\",\"subtype\":\"success\",\"result\":\"曲をかけたよ\"}\n"
        );
        assert_eq!(claude_result(out), "曲をかけたよ");
        assert_eq!(claude_result("壊れた出力"), "");
    }

    #[test]
    fn output_len_grows_with_cli_output() {
        let work = std::env::temp_dir().join(format!("nemu-test-output-len-{}", std::process::id()));
        std::fs::create_dir_all(&work).unwrap();
        std::fs::write(work.join("out.txt"), "a").unwrap();
        let before = output_len(&work);
        std::fs::write(work.join("stderr.txt"), "bb").unwrap();
        assert!(output_len(&work) > before);
        let _ = std::fs::remove_dir_all(&work);
    }
}

#[cfg(test)]
mod outcome_tests {
    use super::outcome;

    #[test]
    fn reads_the_result_line() {
        assert_eq!(outcome("ダウンロードできなかった…\n結果：できなかった"), (false, "ダウンロードできなかった…".into()));
        assert_eq!(outcome("落としたよ。C:\\a.pdf\n\n**結果：できた**\n"), (true, "落としたよ。C:\\a.pdf".into()));
        // 印のない答え（前の形）は、できたとみなしてそのまま
        assert_eq!(outcome("かけたよ"), (true, "かけたよ".into()));
        assert_eq!(outcome("結果：できなかった"), (false, "".into()));
    }
}
