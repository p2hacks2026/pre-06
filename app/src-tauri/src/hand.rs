//! NEMU.の手のパーツ：AI（Claude Code・Codex）が呼ぶ道具を、MCP サーバーとしてアプリの中に置く（#14）。
//! 道具は「ウィンドウの一覧・アプリを開く・画面を読む・押す・文字を入れる・キーを押す・スクロールする」。押す・入れる・スクロールは、NEMU. が体で演じてから本当に操作し、
//! 操作のあとの画面の一覧を返す（AI が読み直すための往復を減らすため。実機で、往復が遅さの大きな部分だった）。
//! NEMU. に話させたいことは、操作の `say` に入れる（話すだけの往復をなくすため）。
//! サーバーは `127.0.0.1` だけで待ち、URL に毎回ちがう文字を入れて、ほかのアプリから呼ばれにくくする（`mcp.rs`）。
//! 道具の呼び出しは、AI に任せているあいだだけ受け付け、`ai/` のNEMU.の手のパーツのスレッドに渡す（UI Automation の要素はスレッドをまたげないため）。

use std::sync::mpsc::Sender;
use std::sync::{Mutex, OnceLock};

use rmcp::handler::server::wrapper::Parameters;
use rmcp::model::{CallToolResult, ContentBlock as Content};
use rmcp::{schemars, tool, tool_router, ErrorData};
use serde::Deserialize;
use tokio::sync::oneshot;

/// NEMU.の手のパーツのスレッドにしてほしいこと
pub enum Job {
    Windows,
    ClickStart,
    Read { window: Option<usize> },
    Click { id: usize, irreversible: bool, say: Option<String> },
    Type { id: usize, text: String, submit: bool, irreversible: bool, say: Option<String> },
    Scroll { down: bool, say: Option<String> },
    OpenApp { name: String, say: Option<String> },
    Key { key: String, say: Option<String> },
    FindFiles { query: String, folder: Option<String> },
    See,
    ClickAt { x: f64, y: f64, kind: crate::screen::ClickKind, irreversible: bool, say: Option<String> },
    TypeHere { text: String, submit: bool, irreversible: bool, say: Option<String> },
    OpenFiles { paths: Vec<String>, app: Option<String>, say: Option<String> },
    /// Claude Code が、前もって許していない道具を使ってよいか聞いてきた（`--permission-prompt-tool`）
    Approve { tool: String, input: serde_json::Value },
}

/// NEMU.の手のパーツのスレッドへの頼みと、返事の受け口
pub type Request = (Job, oneshot::Sender<Result<String, String>>);

/// いま AI に任せているNEMU.の手のパーツのスレッド。任せていないときは None
static CURRENT: Mutex<Option<Sender<Request>>> = Mutex::new(None);
/// MCP サーバーの URL（最初に AI に任せるときに立てる）
static URL: OnceLock<String> = OnceLock::new();

/// 道具の呼び出しを、`jobs` に渡すようにする。`stop` を呼ぶまで
pub fn connect(jobs: Sender<Request>) {
    *CURRENT.lock().unwrap() = Some(jobs);
}

pub fn disconnect() {
    *CURRENT.lock().unwrap() = None;
}

/// MCP サーバーを立てて（立っていればそのまま）、URL を返す
pub fn serve() -> Result<String, String> {
    if let Some(url) = URL.get() {
        return Ok(url.clone());
    }
    let url = crate::mcp::serve("MCP サーバー", Hand)?;
    Ok(URL.get_or_init(|| url).clone())
}

/// AI から見た道具
#[derive(Clone)]
struct Hand;

#[derive(Deserialize, schemars::JsonSchema)]
struct ReadArgs {
    /// list_windows の番号。入れると、そのウィンドウ（アプリ）に切りかえて読む。入れなければ、いま操作しているウィンドウを読む
    window: Option<usize>,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct ClickArgs {
    /// 画面の一覧の番号
    id: usize,
    /// 押すと取り消せない（送信・購入・注文・削除・投稿・支払いなど）なら true。NEMU. が使う人に確認してから押す（#164）
    #[serde(default)]
    irreversible: bool,
    /// 押す前に NEMU. が使う人に言うこと（20 文字くらいまで。なくてもよい）
    say: Option<String>,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct TypeArgs {
    /// 画面の一覧の、入れられるもの（textbox・combobox）の番号
    id: usize,
    /// 入れる文字
    text: String,
    /// true なら、入れたあとに Enter を押す（検索するとき）
    #[serde(default)]
    submit: bool,
    /// Enter を押すと取り消せない（メッセージを送る・投稿するなど）なら true。NEMU. が使う人に確認してから Enter を押す（#164）
    #[serde(default)]
    irreversible: bool,
    /// 入れる前に NEMU. が使う人に言うこと（20 文字くらいまで。なくてもよい）
    say: Option<String>,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct OpenAppArgs {
    /// アプリの名前（スタートメニューに出ている名前。例："MusicBee"、"メモ帳"、"Spotify"）
    name: String,
    /// 開く前に NEMU. が使う人に言うこと（20 文字くらいまで。なくてもよい）
    say: Option<String>,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct KeyArgs {
    /// 押すキー。メディアキー：play_pause・next_track・prev_track・stop・volume_up・volume_down・mute。
    /// ほかに enter・tab・escape・space・backspace・delete・up・down・left・right・home・end・pageup・pagedown・f1〜f12・1文字。
    /// ctrl・alt・shift と + でつなげる（例："ctrl+f"）
    key: String,
    /// 押す前に NEMU. が使う人に言うこと（20 文字くらいまで。なくてもよい）
    say: Option<String>,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct ClickAtArgs {
    /// see で見た画像の横の位置（左から何ピクセル）
    x: f64,
    /// see で見た画像の縦の位置（上から何ピクセル）
    y: f64,
    /// "left"（ふつう）・"double"（ダブルクリック）・"right"（右クリック）。なければ left
    #[serde(default)]
    button: Option<String>,
    /// 押すと取り消せない（送信・購入・注文・削除・投稿・支払いなど）なら true。NEMU. が使う人に確認してから押す
    #[serde(default)]
    irreversible: bool,
    /// 押す前に NEMU. が使う人に言うこと（20 文字くらいまで。なくてもよい）
    say: Option<String>,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct TypeHereArgs {
    /// 入れる文字
    text: String,
    /// true なら、入れたあとに Enter を押す
    #[serde(default)]
    submit: bool,
    /// Enter で送ると取り消せない（送信・投稿など）なら true。NEMU. が使う人に確認してから Enter を押す
    #[serde(default)]
    irreversible: bool,
    /// 入れる前に NEMU. が使う人に言うこと（20 文字くらいまで。なくてもよい）
    say: Option<String>,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct FindArgs {
    /// 探す言葉。スペースで区切ると、ぜんぶ入っているものを探す（例："macico"、"macico アルバムの名前"）
    query: String,
    /// 探すフォルダ（なければ、ミュージック・ビデオ・デスクトップ・ドキュメント・ダウンロード）
    folder: Option<String>,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct OpenFilesArgs {
    /// 開くファイルかフォルダの場所（find_files で見つけたもの）。フォルダなら、中の音楽・動画のファイルを名前の順に渡す
    paths: Vec<String>,
    /// 開くアプリの名前（例："MusicBee"）。なければ、ファイルごとに決まっているアプリで開く
    app: Option<String>,
    /// 開く前に NEMU. が使う人に言うこと（20 文字くらいまで。なくてもよい）
    say: Option<String>,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct ApproveArgs {
    /// 使おうとしている道具の名前
    tool_name: String,
    /// 道具に渡す入力
    #[serde(default)]
    input: serde_json::Value,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct ScrollArgs {
    /// "down"（下へ）か "up"（上へ）
    direction: String,
    /// スクロールする前に NEMU. が使う人に言うこと（20 文字くらいまで。なくてもよい）
    say: Option<String>,
}

#[tool_router(server_handler)]
impl Hand {
    #[tool(
        description = "パソコンに出ているウィンドウ（アプリ）の一覧（番号・アプリ・タイトル）を返す。最初に使い、頼みごとに合うウィンドウの番号を read_screen の window に入れる。0 番は NEMU. 専用の Chrome（Web を見る・操作するときだけ選ぶ。選ぶと開く）。NEMU. の拡張でつながっていれば、ふだんの Chrome（ログインしたまま）のタブと「新しいタブを開く」も出る。"
    )]
    async fn list_windows(&self) -> Result<String, ErrorData> {
        ask(Job::Windows).await
    }

    #[tool(
        description = "いま操作しているウィンドウの画面を読む。タイトルと、見えている押せるもの・入れられるものの一覧（番号・種類・名前・入っている文字）を返す。window に list_windows の番号を入れると、そのウィンドウに切りかえて読む（はじめは何も選んでいないので、最初は window を入れる）。click・type_text・scroll・press_key は操作のあとの一覧を返すので、読み直さなくてよい。"
    )]
    async fn read_screen(&self, Parameters(args): Parameters<ReadArgs>) -> Result<String, ErrorData> {
        ask(Job::Read { window: args.window }).await
    }

    #[tool(
        description = "画面の一覧の番号のもの（ボタン・リンク・タブなど）を押す。NEMU. が歩いていって、手を伸ばして押す。押したあとの画面の一覧を返す。"
    )]
    async fn click(&self, Parameters(args): Parameters<ClickArgs>) -> Result<String, ErrorData> {
        ask(Job::Click {
            id: args.id,
            irreversible: args.irreversible,
            say: args.say,
        })
        .await
    }

    #[tool(
        description = "画面の一覧の番号の入れられるもの（textbox など）に文字を入れる。submit が true なら Enter も押す。前に入っていた文字は消える。入れたあとの画面の一覧を返す。"
    )]
    async fn type_text(&self, Parameters(args): Parameters<TypeArgs>) -> Result<String, ErrorData> {
        ask(Job::Type {
            id: args.id,
            text: args.text,
            submit: args.submit,
            irreversible: args.irreversible,
            say: args.say,
        })
        .await
    }

    #[tool(
        description = "Windows のタスクバーにあるスタートボタンを実際にクリックし、開いたスタートメニューの一覧を返す。スタートから操作するよう頼まれたときに使う。アプリを検索するときは、このあと type_here で名前をキーボード入力する。"
    )]
    async fn click_start(&self) -> Result<String, ErrorData> {
        ask(Job::ClickStart).await
    }

    #[tool(
        description = "スタートメニューかデスクトップにあるアプリを、名前で直接開く。スタートボタン自体を押すときは click_start を使う。"
    )]
    async fn open_app(&self, Parameters(args): Parameters<OpenAppArgs>) -> Result<String, ErrorData> {
        ask(Job::OpenApp { name: args.name, say: args.say }).await
    }

    #[tool(
        description = "キーを押す。音楽の再生・一時停止・次の曲・音量は、メディアキー（play_pause など）で、どのウィンドウでも効く。ほかのキーは、いま操作しているウィンドウに送る。画面の一覧に押すものがほとんどないアプリは、ショートカットのキーで操作する。押したあとの画面の一覧を返す。"
    )]
    async fn press_key(&self, Parameters(args): Parameters<KeyArgs>) -> Result<String, ErrorData> {
        ask(Job::Key { key: args.key, say: args.say }).await
    }

    #[tool(
        description = "いま操作しているウィンドウの画像を見る（ほかのウィンドウの後ろにあっても、そのウィンドウだけを撮る）。read_screen の一覧に押したいものが出てこないとき（画面を自分で描くアプリ：音楽プレーヤー・ゲーム・お絵かきアプリなど）に使い、画像の座標を click_at に入れて押す。"
    )]
    async fn see(&self) -> Result<CallToolResult, ErrorData> {
        let answer = ask(Job::See).await?;
        let (image, text) = unpack_image(&answer);
        let mut content = vec![Content::text(text)];
        if let Some(image) = image {
            content.push(Content::image(image, "image/jpeg"));
        }
        Ok(CallToolResult::success(content))
    }

    #[tool(
        description = "see で見た画像の座標（x, y）を押す。read_screen の一覧に出てこないもの用（一覧に出ているものは click で押す）。button で、ダブルクリック・右クリックもできる。押したあとの画面の一覧を返す。押せたかは see で確かめる。"
    )]
    async fn click_at(&self, Parameters(args): Parameters<ClickAtArgs>) -> Result<String, ErrorData> {
        use crate::screen::ClickKind;
        let kind = match args.button.as_deref().map(str::trim) {
            Some("double") => ClickKind::Double,
            Some("right") => ClickKind::Right,
            _ => ClickKind::Left,
        };
        ask(Job::ClickAt { x: args.x, y: args.y, kind, irreversible: args.irreversible, say: args.say }).await
    }

    #[tool(
        description = "いまのウィンドウの、カーソルのあるところに文字を入れる。read_screen の一覧に出てこない入れるところ（click_at で押した検索欄など）用。一覧に出ている textbox には type_text を使う。submit が true なら Enter も押す。"
    )]
    async fn type_here(&self, Parameters(args): Parameters<TypeHereArgs>) -> Result<String, ErrorData> {
        ask(Job::TypeHere { text: args.text, submit: args.submit, irreversible: args.irreversible, say: args.say }).await
    }

    #[tool(
        description = "パソコンの中のファイル・フォルダを名前で探す（ミュージック・ビデオ・デスクトップ・ドキュメント・ダウンロードの中）。曲・アルバム・アーティストのフォルダや、開きたいファイルを見つけるのに使う。見つかった場所の一覧を返す。"
    )]
    async fn find_files(&self, Parameters(args): Parameters<FindArgs>) -> Result<String, ErrorData> {
        ask(Job::FindFiles { query: args.query, folder: args.folder }).await
    }

    #[tool(
        description = "ファイルやフォルダを、アプリ（例：MusicBee）に渡して開く。音楽プレーヤーにアルバムのフォルダや曲のファイルを渡すと、その曲がかかる（画面で曲を選べないプレーヤーで使う）。開いたあとの画面の一覧を返す。"
    )]
    async fn open_files(&self, Parameters(args): Parameters<OpenFilesArgs>) -> Result<String, ErrorData> {
        ask(Job::OpenFiles { paths: args.paths, app: args.app, say: args.say }).await
    }

    #[tool(
        description = "Claude Code が、道具を使ってよいかを NEMU. に聞くための道具（--permission-prompt-tool）。AI は自分では呼ばない。"
    )]
    async fn approve(&self, Parameters(args): Parameters<ApproveArgs>) -> Result<String, ErrorData> {
        ask(Job::Approve { tool: args.tool_name, input: args.input }).await
    }

    #[tool(
        description = "ページをスクロールする。direction は \"down\" か \"up\"。スクロールしたあとの画面の一覧を返す。"
    )]
    async fn scroll(&self, Parameters(args): Parameters<ScrollArgs>) -> Result<String, ErrorData> {
        ask(Job::Scroll {
            down: args.direction != "up",
            say: args.say,
        })
        .await
    }
}

/// デバッグ用（AI の代わりに人が道具を呼ぶ。`ai::start_manual`）：道具 `name` を、AI が MCP で呼んだときと同じ引数（JSON）で呼ぶ。
/// 返すのは、AI に返す文と、`see` なら画像（JPEG の base64）
pub async fn call(name: &str, args: serde_json::Value) -> Result<(String, Option<String>), String> {
    fn parse<T: serde::de::DeserializeOwned>(args: serde_json::Value) -> Result<Parameters<T>, ErrorData> {
        // 引数のない道具は、空の欄でも呼べるように
        let args = if args.is_null() { serde_json::json!({}) } else { args };
        serde_json::from_value(args).map(Parameters).map_err(|e| fail(&format!("引数が合わない：{e}")))
    }
    let hand = Hand;
    let answer = match name {
        "list_windows" => hand.list_windows().await,
        "read_screen" => async { hand.read_screen(parse(args)?).await }.await,
        "click" => async { hand.click(parse(args)?).await }.await,
        "type_text" => async { hand.type_text(parse(args)?).await }.await,
        "click_start" => hand.click_start().await,
        "open_app" => async { hand.open_app(parse(args)?).await }.await,
        "press_key" => async { hand.press_key(parse(args)?).await }.await,
        // see の MCP の返事は画像と文に分かれているので、分ける前の返事を受け取る
        "see" => ask(Job::See).await,
        "click_at" => async { hand.click_at(parse(args)?).await }.await,
        "type_here" => async { hand.type_here(parse(args)?).await }.await,
        "find_files" => async { hand.find_files(parse(args)?).await }.await,
        "open_files" => async { hand.open_files(parse(args)?).await }.await,
        "scroll" => async { hand.scroll(parse(args)?).await }.await,
        _ => Err(fail(&format!("「{name}」という道具はない"))),
    }
    .map_err(|e| e.message.to_string())?;
    let (image, text) = unpack_image(&answer);
    Ok((text, image))
}

/// NEMU.の手のパーツのスレッドに頼んで、返事を待つ
async fn ask(job: Job) -> Result<String, ErrorData> {
    let (reply, answer) = oneshot::channel();
    let sent = CURRENT
        .lock()
        .unwrap()
        .as_ref()
        .is_some_and(|jobs| jobs.send((job, reply)).is_ok());
    if !sent {
        return Err(fail("NEMU. はいま操作を任されていない（止められた）"));
    }
    answer
        .await
        .map_err(|_| fail("NEMU. が操作をやめた（止められた）"))?
        .map_err(|e| fail(&e))
}

/// 画像つきの返事の頭の印（`ai/` が `see` の返事に、JPEG を base64 にしてつける）
const IMAGE_MARK: &str = "\u{1}image:";

/// `see` の返事を作る：JPEG の画像と、AI に読ませる文
pub fn pack_image(jpeg: &[u8], text: &str) -> String {
    use base64::Engine;
    format!("{IMAGE_MARK}{}\u{1}{text}", base64::engine::general_purpose::STANDARD.encode(jpeg))
}

/// `pack_image` の返事から画像を外して、文だけにする（ログに画像を残さないため）
pub fn without_image(answer: &str) -> String {
    match unpack_image(answer) {
        (Some(_), text) => format!("（画像は省略）{text}"),
        (None, text) => text,
    }
}

/// `pack_image` の返事を、画像（base64）と文に分ける
fn unpack_image(answer: &str) -> (Option<String>, String) {
    match answer.strip_prefix(IMAGE_MARK).and_then(|rest| rest.split_once('\u{1}')) {
        Some((image, text)) => (Some(image.to_string()), text.to_string()),
        None => (None, answer.to_string()),
    }
}

fn fail(message: &str) -> ErrorData {
    ErrorData::internal_error(message.to_string(), None)
}

#[cfg(test)]
mod tests {
    #[test]
    fn packs_images() {
        let packed = super::pack_image(&[0xFF, 0xD8, 0xFF], "画像（幅 10・高さ 20）");
        assert_eq!(
            super::unpack_image(&packed),
            (Some("/9j/".to_string()), "画像（幅 10・高さ 20）".to_string())
        );
        assert_eq!(super::unpack_image("ふつうの返事"), (None, "ふつうの返事".to_string()));
    }
}
