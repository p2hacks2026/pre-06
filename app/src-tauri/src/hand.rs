//! NEMU.の手のパーツ：AI（Claude Code・Codex）が呼ぶ道具を、MCP サーバーとしてアプリの中に置く（#14）。
//! 道具は「ウィンドウの一覧・アプリを開く・画面を読む・押す・文字を入れる・キーを押す・スクロールする」。押す・入れる・スクロールは、NEMU. が体で演じてから本当に操作し、
//! 操作のあとの画面の一覧を返す（AI が読み直すための往復を減らすため。実機で、往復が遅さの大きな部分だった）。
//! NEMU. に話させたいことは、操作の `say` に入れる（話すだけの往復をなくすため）。
//! サーバーは `127.0.0.1` だけで待ち、URL に毎回ちがう文字を入れて、ほかのアプリから呼ばれにくくする。
//! 道具の呼び出しは、AI に任せているあいだだけ受け付け、`ai.rs` のNEMU.の手のパーツのスレッドに渡す（UI Automation の要素はスレッドをまたげないため）。

use std::sync::mpsc::Sender;
use std::sync::{Arc, Mutex, OnceLock};

use rmcp::handler::server::wrapper::Parameters;
use rmcp::transport::streamable_http_server::session::local::LocalSessionManager;
use rmcp::transport::streamable_http_server::{StreamableHttpServerConfig, StreamableHttpService};
use rmcp::{schemars, tool, tool_router, ErrorData};
use serde::Deserialize;
use tokio::sync::oneshot;

/// NEMU.の手のパーツのスレッドにしてほしいこと
pub enum Job {
    Windows,
    Read { window: Option<usize> },
    Click { id: usize, irreversible: bool, say: Option<String> },
    Type { id: usize, text: String, submit: bool, irreversible: bool, say: Option<String> },
    Scroll { down: bool, say: Option<String> },
    OpenApp { name: String, say: Option<String> },
    Key { key: String, say: Option<String> },
    FindFiles { query: String, folder: Option<String> },
    OpenFiles { paths: Vec<String>, app: Option<String>, say: Option<String> },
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
    let url = tauri::async_runtime::block_on(async {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .map_err(|e| format!("MCP サーバーを立てられなかった: {e}"))?;
        let port = listener.local_addr().map_err(|e| e.to_string())?.port();
        let path = format!("/mcp-{}", secret());
        let service = StreamableHttpService::new(
            || Ok(Hand),
            Arc::new(LocalSessionManager::default()),
            StreamableHttpServerConfig::default(),
        );
        let router = axum::Router::new().nest_service(&path, service);
        tauri::async_runtime::spawn(async move {
            if let Err(e) = axum::serve(listener, router).await {
                eprintln!("MCP サーバーが止まった: {e}");
            }
        });
        Ok::<_, String>(format!("http://127.0.0.1:{port}{path}"))
    })?;
    Ok(URL.get_or_init(|| url).clone())
}

/// URL に入れる、毎回ちがう文字
fn secret() -> String {
    use std::hash::{BuildHasher, Hasher};
    let mut hasher = std::collections::hash_map::RandomState::new().build_hasher();
    hasher.write_u128(
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0),
    );
    format!("{:016x}", hasher.finish())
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
struct ScrollArgs {
    /// "down"（下へ）か "up"（上へ）
    direction: String,
    /// スクロールする前に NEMU. が使う人に言うこと（20 文字くらいまで。なくてもよい）
    say: Option<String>,
}

#[tool_router(server_handler)]
impl Hand {
    #[tool(
        description = "パソコンに出ているウィンドウ（アプリ）の一覧（番号・アプリ・タイトル）を返す。最初に使い、頼みごとに合うウィンドウの番号を read_screen の window に入れる。0 番は NEMU. 専用の Chrome（Web を見る・操作するときだけ選ぶ。選ぶと開く）。"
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
        description = "スタートメニューかデスクトップにあるアプリを、名前で開く。開いたウィンドウに切りかえて、画面の一覧を返す。頼まれたアプリが list_windows にないときに使う。"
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

fn fail(message: &str) -> ErrorData {
    ErrorData::internal_error(message.to_string(), None)
}
