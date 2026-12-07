//! 手：AI（Claude Code・Codex）が呼ぶ道具を、MCP サーバーとしてアプリの中に置く（#14）。
//! 道具は「画面を読む・押す・文字を入れる・スクロールする・話す」。押す・入れる・スクロールは、NEMU. が体で演じてから本当に操作する。
//! サーバーは `127.0.0.1` だけで待ち、URL に毎回ちがう文字を入れて、ほかのアプリから呼ばれにくくする。
//! 道具の呼び出しは、AI に任せているあいだだけ受け付け、`ai.rs` の手のスレッドに渡す（UI Automation の要素はスレッドをまたげないため）。

use std::sync::mpsc::Sender;
use std::sync::{Arc, Mutex, OnceLock};

use rmcp::handler::server::wrapper::Parameters;
use rmcp::transport::streamable_http_server::session::local::LocalSessionManager;
use rmcp::transport::streamable_http_server::{StreamableHttpServerConfig, StreamableHttpService};
use rmcp::{schemars, tool, tool_router, ErrorData};
use serde::Deserialize;
use tokio::sync::oneshot;

/// 手のスレッドにしてほしいこと
pub enum Job {
    Read,
    Click { id: usize },
    Type { id: usize, text: String, submit: bool },
    Scroll { down: bool },
    Say { text: String },
}

/// 手のスレッドへの頼みと、返事の受け口
pub type Request = (Job, oneshot::Sender<Result<String, String>>);

/// いま AI に任せている手のスレッド。任せていないときは None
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
struct ClickArgs {
    /// read_screen で読んだ番号
    id: usize,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct TypeArgs {
    /// read_screen で読んだ、入れられるもの（textbox・combobox）の番号
    id: usize,
    /// 入れる文字
    text: String,
    /// true なら、入れたあとに Enter を押す（検索するとき）
    #[serde(default)]
    submit: bool,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct ScrollArgs {
    /// "down"（下へ）か "up"（上へ）
    direction: String,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct SayArgs {
    /// NEMU. の吹き出しに出す言葉（20 文字くらいまで）
    text: String,
}

#[tool_router(server_handler)]
impl Hand {
    #[tool(
        description = "NEMU. の Chrome の画面を読む。ページのタイトルと、見えている押せるもの・入れられるものの一覧（番号・種類・名前・入っている文字）を返す。操作のあとは毎回これで読み直してから、次の操作を決める。"
    )]
    async fn read_screen(&self) -> Result<String, ErrorData> {
        ask(Job::Read).await
    }

    #[tool(
        description = "read_screen で読んだ番号のもの（ボタン・リンク・タブなど）を押す。NEMU. が歩いていって、手を伸ばして押す。"
    )]
    async fn click(&self, Parameters(args): Parameters<ClickArgs>) -> Result<String, ErrorData> {
        ask(Job::Click { id: args.id }).await
    }

    #[tool(
        description = "read_screen で読んだ番号の入れられるもの（textbox など）に文字を入れる。submit が true なら Enter も押す。前に入っていた文字は消える。"
    )]
    async fn type_text(&self, Parameters(args): Parameters<TypeArgs>) -> Result<String, ErrorData> {
        ask(Job::Type {
            id: args.id,
            text: args.text,
            submit: args.submit,
        })
        .await
    }

    #[tool(description = "ページをスクロールする。direction は \"down\" か \"up\"。")]
    async fn scroll(&self, Parameters(args): Parameters<ScrollArgs>) -> Result<String, ErrorData> {
        ask(Job::Scroll {
            down: args.direction != "up",
        })
        .await
    }

    #[tool(description = "NEMU. が使う人に話す（吹き出しに出る）。いまからやることを短く伝えるときに使う。")]
    async fn say(&self, Parameters(args): Parameters<SayArgs>) -> Result<String, ErrorData> {
        ask(Job::Say { text: args.text }).await
    }
}

/// 手のスレッドに頼んで、返事を待つ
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
