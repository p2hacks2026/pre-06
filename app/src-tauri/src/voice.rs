//! NEMU. の声（#343）。この PC の Irodori-TTS で読み上げるワーカー（voice/irodori_voice.py）を、アプリで 1 つだけ動かす。
//! Irodori の環境がない PC では何もしない（吹き出しとチャットは、文字だけになる）。docs/voice.md

use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashMap},
    fs::{self, File},
    io::Write,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::Mutex,
};
use tauri::{AppHandle, Manager, State};

use crate::memory::Owner;

#[derive(Default)]
struct VoiceState {
    enabled: bool,
    worker: Option<Child>,
}

#[derive(Default)]
pub struct Voice(Mutex<VoiceState>);

#[derive(Deserialize, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum VoiceRequest {
    Configure { enabled: bool },
    /// モデルの用意を始める（GPU のある PC だけ。ワーカーが決める）
    Warm,
    /// 吹き出しのセリフ
    Bubble { text: String, style: String },
    /// 使う人がチャットで話しかけた（前の読み上げを止め、モデルの用意を始める）
    ChatStart,
    /// 次の返事が始まる（前の返事の読み上げは続ける）。ネルカの返事なら nelka が true
    ChatNext {
        #[serde(default)]
        nelka: bool,
    },
    ChatDelta { text: String },
    ChatFinish { text: String },
    ChatStop,
    Stop,
    /// 記録を消す。読み上げの待ちと、覚えている音声も捨てる
    Forget,
    /// 声のサービスとキーと声（#591）。バックエンドだけが送る（フロントエンドからは受けない）。キーが空なら使わない（Irodori で読む）
    /// nelka はネルカの声（空ならネルカは話さない）。model・instructions は OpenAI、region は Azure だけ
    Cloud { service: String, key: String, voice: String, nelka: String, model: String, instructions: String, region: String },
}

/// Irodori の環境の Python（仮想環境のフォルダの名前は env か venv）
fn python(root: &Path) -> Option<PathBuf> {
    ["env", "venv"].iter().map(|name| root.join(name).join("Scripts/python.exe")).find(|path| path.is_file())
}

fn runtime_present(root: &Path) -> bool {
    python(root).is_some()
        && root.join("src/irodori_tts/inference_runtime.py").is_file()
        && ["", "-MF"].iter().any(|name| root.join(format!("hf-cache/hub/models--Aratako--Irodori-TTS-v5-Small{name}")).is_dir())
        && root.join("hf-cache/hub/models--Aratako--Semantic-DACVAE-Japanese-32dim").is_dir()
}

/// Irodori の環境：環境変数 NEMU_IRODORI_HOME か、アプリのデータのフォルダの irodori
fn runtime_root(app: &AppHandle) -> Option<PathBuf> {
    if !cfg!(windows) {
        return None;
    }
    let root = match std::env::var_os("NEMU_IRODORI_HOME") {
        Some(path) => PathBuf::from(path),
        None => app.path().app_data_dir().ok()?.join("irodori"),
    };
    runtime_present(&root).then_some(root)
}

/// デバッグ用の声の段階の表示（#595）。段階が変わるたびに、前の段階にかかった秒数と一緒に NEMU. のウィンドウへ送る。
/// 段階：（待ち受け中 →）聞いている → 文字にしている → 返事を考え中 → 声を作っている → 読み上げ中 → 終わり
static STAGE: Mutex<Option<(String, std::time::Instant)>> = Mutex::new(None);

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct StageEvent {
    stage: String,
    /// 前の段階と、それにかかった秒数
    previous: Option<String>,
    seconds: Option<f32>,
}

/// NEMU. が声を出している（出しそうな）段階か。待ち受け（#624）が自分の声を聞き取らないように使う
fn speaking_stage(name: &str) -> bool {
    name == "読み上げ中" || name.starts_with("声を作っている") || name == "声のモデルを読み込み中"
}

/// 最後に声を出す段階だった時刻（いま出していれば None を返す quiet_for のため）
static LAST_SPOKE: Mutex<Option<std::time::Instant>> = Mutex::new(None);

/// NEMU. が黙ってからの時間。いま声を出す段階なら None。一度も話していなければとても長い時間
pub fn quiet_for() -> Option<std::time::Duration> {
    let current = STAGE.lock().unwrap_or_else(|e| e.into_inner());
    if current.as_ref().is_some_and(|(stage, _)| speaking_stage(stage)) {
        return None;
    }
    let last = *LAST_SPOKE.lock().unwrap_or_else(|e| e.into_inner());
    Some(last.map_or(std::time::Duration::MAX, |at| at.elapsed()))
}

pub fn stage(app: &AppHandle, name: &str) {
    use tauri::Emitter;
    let mut current = STAGE.lock().unwrap_or_else(|e| e.into_inner());
    if current.as_ref().is_some_and(|(stage, _)| stage == name) {
        return;
    }
    if current.as_ref().is_some_and(|(stage, _)| speaking_stage(stage)) {
        *LAST_SPOKE.lock().unwrap_or_else(|e| e.into_inner()) = Some(std::time::Instant::now());
    }
    let previous = current.take();
    *current = Some((name.to_string(), std::time::Instant::now()));
    let event = StageEvent {
        stage: name.into(),
        seconds: previous.as_ref().map(|(_, since)| since.elapsed().as_secs_f32()),
        previous: previous.map(|(stage, _)| stage),
    };
    let _ = app.emit_to("main", "voice-stage", event);
}

/// 声を出す設定がオンで、声を作れるか
pub fn enabled(app: &AppHandle) -> bool {
    app.state::<Voice>().0.lock().is_ok_and(|state| state.enabled) && runtime_root(app).is_some()
}

#[tauri::command]
pub fn voice_available(app: AppHandle) -> bool {
    runtime_root(&app).is_some()
}

fn start_worker(app: &AppHandle, root: &Path) -> std::io::Result<Child> {
    let assets = app.path().resource_dir().map_err(std::io::Error::other)?.join("voice");
    // Python が読めるように、先頭の \\?\ を外す
    let assets = PathBuf::from(assets.to_string_lossy().trim_start_matches(r"\\?\"));
    let logs = app.path().app_cache_dir().map_err(std::io::Error::other)?;
    fs::create_dir_all(&logs)?;
    let log = File::create(logs.join("voice.log"))?;
    let python = python(root).ok_or(std::io::ErrorKind::NotFound)?;
    let mut command = Command::new(python);
    command
        .args(["-I", "-X", "utf8", "-B", "-u"])
        .arg(assets.join("irodori_voice.py"))
        .arg(root)
        .arg(assets)
        .current_dir(root)
        .env("HF_HOME", root.join("hf-cache"))
        .env("HF_HUB_OFFLINE", "1")
        .env("TRANSFORMERS_OFFLINE", "1")
        .env("OPENBLAS_NUM_THREADS", "1")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(log.try_clone()?);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let mut child = command.spawn()?;
    // ワーカーは段階（{"stage": …}）を 1 行ずつ書く。ほかの行はログへ
    if let Some(out) = child.stdout.take() {
        let app = app.clone();
        std::thread::spawn(move || {
            use std::io::BufRead;
            let mut log = log;
            for line in std::io::BufReader::new(out).lines().map_while(Result::ok) {
                let value = serde_json::from_str::<serde_json::Value>(&line).ok();
                if let Some(report) = value.as_ref().and_then(cloud_report) {
                    cloud_failed(&app, report);
                    continue;
                }
                match value.and_then(|v| v.get("stage")?.as_str().map(String::from)) {
                    Some(name) => stage(&app, &name),
                    None => {
                        let _ = writeln!(log, "{line}");
                    }
                }
            }
        });
    }
    Ok(child)
}

impl Voice {
    fn request(&self, app: &AppHandle, request: VoiceRequest) -> Result<(), String> {
        let mut state = self.0.lock().map_err(|error| error.to_string())?;
        let request = match request {
            VoiceRequest::Configure { enabled } => {
                state.enabled = enabled;
                if enabled {
                    VoiceRequest::Warm
                } else {
                    VoiceRequest::Stop
                }
            }
            other => other,
        };
        let quiet = matches!(request, VoiceRequest::Stop | VoiceRequest::Forget | VoiceRequest::ChatStop);
        if !state.enabled && !quiet {
            return Ok(());
        }
        let worker = &mut state.worker;
        if let Some(child) = worker.as_mut() {
            if child.try_wait().map_err(|error| error.to_string())?.is_some() {
                *worker = None;
            }
        }
        if worker.is_none() && matches!(request, VoiceRequest::Warm | VoiceRequest::Bubble { .. } | VoiceRequest::ChatStart | VoiceRequest::ChatNext { .. }) {
            if let Some(root) = runtime_root(app) {
                let mut child = start_worker(app, &root).map_err(|error| error.to_string())?;
                // 起動したワーカーには、まず声のサービスのキーと声を渡す
                if let Some(stdin) = child.stdin.as_mut() {
                    write_line(stdin, &cloud_in_use())?;
                }
                *worker = Some(child);
            }
        }
        if let Some(stdin) = worker.as_mut().and_then(|child| child.stdin.as_mut()) {
            // 返事を読むたびに、保存してあるキーと声を渡し直す。起動したときに渡せていなかったり、
            // 一度失敗して声のサービスを止めていたりしても、「保存する」を押さずに次の返事からそのサービスで読む
            if matches!(request, VoiceRequest::ChatStart | VoiceRequest::ChatNext { .. }) {
                write_line(stdin, &cloud_in_use())?;
            }
            write_line(stdin, &request)?;
        }
        Ok(())
    }
}

fn write_line(stdin: &mut std::process::ChildStdin, request: &VoiceRequest) -> Result<(), String> {
    let mut message = serde_json::to_vec(request).map_err(|error| error.to_string())?;
    message.push(b'\n');
    stdin.write_all(&message).map_err(|error| error.to_string())
}

/// 声のサービス（#591 の ElevenLabs に、OpenAI・Google・Azure を足した）。設定の「声」のタブで 1 つ選ぶ。
/// キーがない・同意していない・失敗したときは、この PC の Irodori で読む
#[derive(Clone, Copy, Debug, PartialEq)]
enum Service {
    Irodori,
    ElevenLabs,
    OpenAi,
    Google,
    Azure,
}

impl Service {
    const ALL: [Service; 5] = [Service::Irodori, Service::ElevenLabs, Service::OpenAi, Service::Google, Service::Azure];

    fn id(self) -> &'static str {
        match self {
            Service::Irodori => "irodori",
            Service::ElevenLabs => "elevenlabs",
            Service::OpenAi => "openai",
            Service::Google => "google",
            Service::Azure => "azure",
        }
    }

    fn from_id(id: &str) -> Option<Self> {
        Service::ALL.into_iter().find(|service| service.id() == id)
    }

    /// 画面と吹き出しに出す名前
    fn label(self) -> &'static str {
        match self {
            Service::Irodori => "この PC の声（Irodori）",
            Service::ElevenLabs => "ElevenLabs",
            Service::OpenAi => "OpenAI",
            Service::Google => "Google",
            Service::Azure => "Azure",
        }
    }

    /// Windows の資格情報の名前。ElevenLabs は #591 からの名前のまま（保存済みのキーをそのまま使う）
    fn target(self) -> Option<&'static str> {
        match self {
            Service::Irodori => None,
            Service::ElevenLabs => Some("NEMU./ElevenLabs"),
            Service::OpenAi => Some("NEMU./OpenAI"),
            Service::Google => Some("NEMU./Google"),
            Service::Azure => Some("NEMU./Azure"),
        }
    }

    /// キーのほかに入れる項目（設定の画面の欄と同じ）
    fn fields(self) -> &'static [&'static str] {
        match self {
            Service::Irodori => &[],
            Service::ElevenLabs | Service::Google => &["voice", "nelka"],
            Service::OpenAi => &["model", "voice", "nelka", "instructions"],
            Service::Azure => &["region", "voice", "nelka"],
        }
    }

    /// AI との接続の同意（consent.rs）がないとつながないか。ElevenLabs は同意の対象にしない（タコ山田、2026-12-12）
    fn needs_consent(self) -> bool {
        matches!(self, Service::OpenAi | Service::Google | Service::Azure)
    }
}

/// 資格情報に置いた、1 つのサービスのキーと項目（"key" と fields の名前）
type Stored = BTreeMap<String, String>;

/// 選んだサービスを覚える資格情報の名前（秘密ではないが、キーと同じ場所に置く）
const SELECTED_TARGET: &str = "NEMU./VoiceService";

/// 選んでいるサービス。何も選んでいなければ ElevenLabs（#591 のころと同じ。キーがなければ Irodori で読む）
fn selected() -> Service {
    cloud::load(SELECTED_TARGET).and_then(|saved| Service::from_id(saved.get("service")?)).unwrap_or(Service::ElevenLabs)
}

fn stored(service: Service) -> Stored {
    service.target().and_then(cloud::load).unwrap_or_default()
}

/// 声の ID を入れていないときの NEMU. の声（Irodori の声の3分の見本から作ったクローン）
const DEFAULT_VOICE: &str = "dDJKwqbMTcVaveToxEwj";
/// ネルカの声の ID を入れていないときのネルカの声（チームが選んだ声）
const DEFAULT_NELKA: &str = "eymz1ANTJnON6eFsgi2l";

/// 前に既定だった NEMU. の声（「NEMU. P8-1」「NEMU.1」）。保存されていても、今の既定の声に読み替える
const OLD_VOICES: [&str; 2] = ["wW8KIEcuJe4vydoWAPay", "MhrDlQMNapfxJL7Fwopy"];

/// 保存しておく声の ID。既定の声（前の既定も）なら空にして、既定が変わったらそれに付いていく
fn to_store(id: String, default: &str) -> String {
    if id == default || OLD_VOICES.contains(&id.as_str()) { String::new() } else { id }
}

/// 空（または前の既定の声）なら既定の声
fn or_default(id: String, default: &str) -> String {
    let id = to_store(id, default);
    if id.is_empty() { default.to_string() } else { id }
}

/// OpenAI のモデルを入れていないとき
const DEFAULT_OPENAI_MODEL: &str = "gpt-4o-mini-tts";

/// 画面に出す項目の値。ElevenLabs の声と OpenAI のモデルは、空なら既定のものを出す
fn shown_fields(service: Service, saved: &Stored) -> Stored {
    service
        .fields()
        .iter()
        .map(|&name| {
            let value = saved.get(name).cloned().unwrap_or_default();
            let value = match (service, name) {
                (Service::ElevenLabs, "voice") => or_default(value, DEFAULT_VOICE),
                (Service::ElevenLabs, "nelka") => or_default(value, DEFAULT_NELKA),
                (Service::OpenAi, "model") if value.is_empty() => DEFAULT_OPENAI_MODEL.into(),
                _ => value,
            };
            (name.to_string(), value)
        })
        .collect()
}

/// ワーカーに渡す設定。Irodori を選んだとき・同意が要るのにないときは、キーを空にして Irodori で読ませる
fn worker_config(service: Service, saved: &Stored, agreed: bool) -> VoiceRequest {
    let off = service == Service::Irodori || (service.needs_consent() && !agreed);
    let fields = shown_fields(service, saved);
    let field = |name: &str| if off { String::new() } else { fields.get(name).cloned().unwrap_or_default() };
    VoiceRequest::Cloud {
        service: service.id().into(),
        key: if off { String::new() } else { saved.get("key").cloned().unwrap_or_default() },
        voice: field("voice"),
        nelka: field("nelka"),
        model: field("model"),
        instructions: field("instructions"),
        region: field("region"),
    }
}

/// 起動したワーカーと、設定を変えたときに渡すもの
fn cloud_in_use() -> VoiceRequest {
    let service = selected();
    worker_config(service, &stored(service), crate::consent::ai_allowed())
}

/// 選んだサービスの最後の失敗（ワーカーが知らせる。読めたら消える）。設定の画面に出す
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudFailure {
    /// "key"（キー・声などが違う）、"network"、"busy"、"credits"（irodori_voice.py の CloudError）
    kind: String,
    /// サービスのエラー名と状態（例：401 invalid_api_key）。キーは入らない
    reason: String,
}

static CLOUD_FAILURE: Mutex<Option<CloudFailure>> = Mutex::new(None);
/// キーが違うことを、吹き出しで言ったか（キーを保存し直すまで、くり返し言わない）
static KEY_TOLD: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// ワーカーの行 `{"cloud": {"failed": 種類か null, "reason": …}}` を読む。Some(None) は「読めるようになった」
fn cloud_report(value: &serde_json::Value) -> Option<Option<CloudFailure>> {
    let report = value.get("cloud")?;
    let kind = report.get("failed")?;
    if kind.is_null() {
        return Some(None);
    }
    let kind = kind.as_str().filter(|kind| ["key", "network", "busy", "credits"].contains(kind))?;
    let reason = report.get("reason").and_then(|r| r.as_str()).unwrap_or_default().chars().take(80).collect();
    Some(Some(CloudFailure { kind: kind.into(), reason }))
}

/// サービスの失敗を覚え、設定の画面に知らせる。キーなどが違うときだけ、NEMU. が 1 回だけ言う
/// （ほかの失敗は、この PC の声に切りかえて読むので、吹き出しにはしない）
fn cloud_failed(app: &AppHandle, failure: Option<CloudFailure>) {
    use std::sync::atomic::Ordering;
    use tauri::Emitter;
    let key = failure.as_ref().is_some_and(|f| f.kind == "key");
    *CLOUD_FAILURE.lock().unwrap_or_else(|e| e.into_inner()) = failure;
    if key && !KEY_TOLD.swap(true, Ordering::SeqCst) {
        crate::messages::send_to_body(
            app,
            crate::messages::BodyCommand::Say {
                id: None,
                text: format!("{} のキーか声の設定がちがうみたい…設定を見てね", selected().label()),
                emotion: Some(crate::messages::Emotion::Sad),
            },
        );
    }
    let _ = app.emit_to("settings", "voice-cloud", voice_service_get());
}

/// 設定の画面に返す、1 つのサービスの状態。キーそのものは返さない
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServiceState {
    id: &'static str,
    has_key: bool,
    fields: Stored,
}

/// 設定の画面に返す、声のサービスの状態
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceServices {
    selected: &'static str,
    services: Vec<ServiceState>,
    /// 選んだサービスの最後の失敗。なければ null
    last_error: Option<CloudFailure>,
    /// 選んだサービスが同意の対象で、まだ同意していない（Irodori で読んでいる）
    needs_consent: bool,
}

fn services_state(selected: Service, all: impl Fn(Service) -> Stored, agreed: bool) -> VoiceServices {
    let services: Vec<ServiceState> = Service::ALL
        .into_iter()
        .filter(|service| *service != Service::Irodori)
        .map(|service| {
            let saved = all(service);
            ServiceState { id: service.id(), has_key: saved.get("key").is_some_and(|key| !key.is_empty()), fields: shown_fields(service, &saved) }
        })
        .collect();
    let has_key = services.iter().any(|state| state.id == selected.id() && state.has_key);
    let last_error = if has_key { CLOUD_FAILURE.lock().unwrap_or_else(|e| e.into_inner()).clone() } else { None };
    VoiceServices { selected: selected.id(), services, last_error, needs_consent: has_key && selected.needs_consent() && !agreed }
}

#[tauri::command]
pub fn voice_service_get() -> VoiceServices {
    services_state(selected(), stored, crate::consent::ai_allowed())
}

/// 項目の形を確かめて、保存する値にする（空は「なし」）
fn check_field(service: Service, name: &str, value: &str) -> Result<String, String> {
    let value = value.trim();
    let ok = |max: usize, allowed: fn(char) -> bool| value.chars().count() <= max && value.chars().all(allowed);
    let fine = match (service, name) {
        (Service::ElevenLabs, "voice" | "nelka") => ok(64, |c| c.is_ascii_alphanumeric()),
        (_, "voice" | "nelka") => ok(100, |c| c.is_ascii_alphanumeric() || "-_.:".contains(c)),
        (_, "model") => ok(64, |c| c.is_ascii_alphanumeric() || "-_.".contains(c)),
        (_, "region") => ok(40, |c| c.is_ascii_lowercase() || c.is_ascii_digit()),
        (_, "instructions") => ok(1000, |c| !c.is_control()),
        _ => return Err("この声のサービスにはない項目です".into()),
    };
    if !fine {
        return Err(match name {
            "voice" | "nelka" if service == Service::ElevenLabs => "声の ID は英数字だけで入れてください",
            "voice" | "nelka" => "声の名前は英数字と - _ . だけで入れてください",
            "model" => "モデルは英数字と - _ . だけで入れてください",
            "region" => "リージョンは japaneast のように英小文字と数字で入れてください",
            _ => "話し方の指示は 1000 字までにしてください",
        }
        .into());
    }
    let value = value.to_string();
    Ok(match (service, name) {
        (Service::ElevenLabs, "voice") => to_store(value, DEFAULT_VOICE),
        (Service::ElevenLabs, "nelka") => to_store(value, DEFAULT_NELKA),
        (Service::OpenAi, "model") if value == DEFAULT_OPENAI_MODEL => String::new(),
        _ => value,
    })
}

/// 保存する中身を作る。key が None なら今のキーのまま、空なら消す。キーがないのに声などを入れたときはエラー
fn to_save(service: Service, key: Option<String>, fields: &HashMap<String, String>, before: &Stored) -> Result<Stored, String> {
    let key = match key {
        Some(key) => key.trim().to_string(),
        None => before.get("key").cloned().unwrap_or_default(),
    };
    if key.len() > 256 || !key.chars().all(|c| c.is_ascii_graphic()) {
        return Err("API キーの形が正しくありません".into());
    }
    let mut saved = Stored::new();
    if key.is_empty() {
        // キーを消すときは、そのサービスの項目もまとめて消す
        return Ok(saved);
    }
    for &name in service.fields() {
        saved.insert(name.into(), check_field(service, name, fields.get(name).map(String::as_str).unwrap_or_default())?);
    }
    let needs = |name: &str| saved.get(name).is_some_and(|value| value.is_empty());
    if service != Service::ElevenLabs && needs("voice") {
        return Err("声の名前を入れてください".into());
    }
    if service == Service::Azure && needs("region") {
        return Err("リージョンを入れてください".into());
    }
    saved.insert("key".into(), key);
    saved.retain(|_, value| !value.is_empty());
    Ok(saved)
}

/// 動いているワーカーに、今の設定を渡し直す（設定を変えた・同意を変えたとき）
pub fn refresh(app: &AppHandle) {
    let voice = app.state::<Voice>();
    let Ok(mut state) = voice.0.lock() else { return };
    if let Some(stdin) = state.worker.as_mut().and_then(|child| child.stdin.as_mut()) {
        // ワーカーが止まっていても、次に起動したときに読み直すので、ここの失敗は無視する
        let _ = write_line(stdin, &cloud_in_use());
    }
}

/// 設定の画面から：声のサービスを選び、そのサービスのキー（None なら今のまま、空なら消す）と項目を保存して、動いているワーカーに渡す。
/// Irodori を選んだときは、選んだことだけを覚える
#[tauri::command]
pub fn voice_service_set(app: AppHandle, service: String, key: Option<String>, fields: HashMap<String, String>) -> Result<VoiceServices, String> {
    let service = Service::from_id(&service).ok_or("知らない声のサービスです")?;
    if let Some(target) = service.target() {
        let saved = to_save(service, key, &fields, &stored(service))?;
        cloud::save(target, &saved)?;
    }
    cloud::save(SELECTED_TARGET, &Stored::from([("service".to_string(), service.id().to_string())]))?;
    // 保存し直したら、前の失敗は忘れる（新しいキーで読めなければ、ワーカーがまた知らせる）
    *CLOUD_FAILURE.lock().unwrap_or_else(|e| e.into_inner()) = None;
    KEY_TOLD.store(false, std::sync::atomic::Ordering::SeqCst);
    refresh(&app);
    Ok(voice_service_get())
}

/// 声のサービスのキーと項目を、Windows の資格情報（この PC のこのユーザーだけが読める）に置く。ファイルやログには書かない
#[cfg(windows)]
mod cloud {
    use super::Stored;
    use windows::{
        core::{HSTRING, PWSTR},
        Win32::Security::Credentials::{CredDeleteW, CredFree, CredReadW, CredWriteW, CREDENTIALW, CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC},
    };

    pub fn load(target: &str) -> Option<Stored> {
        let mut found: *mut CREDENTIALW = std::ptr::null_mut();
        unsafe { CredReadW(&HSTRING::from(target), CRED_TYPE_GENERIC, None, &mut found) }.ok()?;
        let blob = unsafe {
            let credential = &*found;
            std::slice::from_raw_parts(credential.CredentialBlob, credential.CredentialBlobSize as usize).to_vec()
        };
        unsafe { CredFree(found as *const _) };
        let saved: serde_json::Map<String, serde_json::Value> = serde_json::from_slice(&blob).ok()?;
        Some(saved.into_iter().filter_map(|(name, value)| Some((name, value.as_str()?.to_string()))).collect())
    }

    /// 中身が空なら消す
    pub fn save(target: &str, saved: &Stored) -> Result<(), String> {
        let name_wide = HSTRING::from(target);
        if saved.values().all(|value| value.is_empty()) {
            let _ = unsafe { CredDeleteW(&name_wide, CRED_TYPE_GENERIC, None) };
            return Ok(());
        }
        let mut blob = serde_json::to_vec(saved).map_err(|error| error.to_string())?;
        let mut name: Vec<u16> = target.encode_utf16().chain([0]).collect();
        let credential = CREDENTIALW {
            Type: CRED_TYPE_GENERIC,
            TargetName: PWSTR(name.as_mut_ptr()),
            CredentialBlobSize: blob.len() as u32,
            CredentialBlob: blob.as_mut_ptr(),
            Persist: CRED_PERSIST_LOCAL_MACHINE,
            ..Default::default()
        };
        unsafe { CredWriteW(&credential, 0) }.map_err(|error| format!("キーを保存できませんでした（{}）", error.code()))
    }
}

#[cfg(not(windows))]
mod cloud {
    use super::Stored;

    pub fn load(_target: &str) -> Option<Stored> {
        None
    }

    pub fn save(_target: &str, _saved: &Stored) -> Result<(), String> {
        Err("この OS では保存できません".into())
    }
}

/// フロントエンドから：声のオン・オフと、吹き出しの読み上げ
#[tauri::command]
pub fn voice_request(app: AppHandle, voice: State<'_, Voice>, request: VoiceRequest) -> Result<(), String> {
    match &request {
        VoiceRequest::Bubble { text, style } => {
            if text.len() > 20_000 || !matches!(style.as_str(), "neutral" | "sleepy" | "happy" | "awkward") {
                return Err("読み上げの本文か話し方が無効です".into());
            }
        }
        VoiceRequest::Configure { .. } | VoiceRequest::ChatStop => {}
        _ => return Err("使えない読み上げ操作です".into()),
    }
    voice.request(&app, request)
}

/// バックエンドから
pub fn send(app: &AppHandle, request: VoiceRequest) {
    if let Err(error) = app.state::<Voice>().request(app, request) {
        eprintln!("声のワーカーに送れなかった: {error}");
    }
}

/// チャットの返事を声のワーカーに送る。ネルカの返事は、ネルカの声があるときだけワーカーが読む
pub fn chat(app: &AppHandle, owner: Owner, request: VoiceRequest) {
    let request = match request {
        VoiceRequest::ChatNext { .. } => VoiceRequest::ChatNext { nelka: owner == Owner::Nelka },
        other => other,
    };
    send(app, request);
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn worker_reports_cloud_failures_and_recovery() {
        let failed = cloud_report(&json!({"cloud": {"failed": "key", "reason": "401 invalid_api_key"}}));
        assert_eq!(failed, Some(Some(CloudFailure { kind: "key".into(), reason: "401 invalid_api_key".into() })));
        assert_eq!(cloud_report(&json!({"cloud": {"failed": null, "reason": ""}})), Some(None));
        // 段階の行や、知らない種類は、失敗として読まない
        assert_eq!(cloud_report(&json!({"stage": "読み上げ中"})), None);
        assert_eq!(cloud_report(&json!({"cloud": {"failed": "other"}})), None);
    }

    fn saved(pairs: &[(&str, &str)]) -> Stored {
        pairs.iter().map(|(name, value)| (name.to_string(), value.to_string())).collect()
    }

    fn key_and_voice(request: &VoiceRequest) -> (String, String, String) {
        match request {
            VoiceRequest::Cloud { service, key, voice, .. } => (service.clone(), key.clone(), voice.clone()),
            _ => panic!("Cloud ではない"),
        }
    }

    #[test]
    fn switching_services_sends_only_that_services_settings() {
        let openai = saved(&[("key", "sk-1"), ("voice", "marin"), ("instructions", "眠そうに")]);
        let VoiceRequest::Cloud { service, key, voice, model, instructions, region, .. } = worker_config(Service::OpenAi, &openai, true) else { panic!() };
        assert_eq!((service.as_str(), key.as_str(), voice.as_str()), ("openai", "sk-1", "marin"));
        assert_eq!((model.as_str(), instructions.as_str(), region.as_str()), (DEFAULT_OPENAI_MODEL, "眠そうに", ""));
        let azure = saved(&[("key", "az"), ("voice", "ja-JP-NanamiNeural"), ("region", "japaneast")]);
        let VoiceRequest::Cloud { service, region, model, .. } = worker_config(Service::Azure, &azure, true) else { panic!() };
        assert_eq!((service.as_str(), region.as_str(), model.as_str()), ("azure", "japaneast", ""));
        // ElevenLabs は、声の ID を入れていなければ既定の声
        let eleven = saved(&[("key", "xi")]);
        assert_eq!(key_and_voice(&worker_config(Service::ElevenLabs, &eleven, false)), ("elevenlabs".into(), "xi".into(), DEFAULT_VOICE.into()));
    }

    #[test]
    fn irodori_reads_without_a_key_without_consent_or_when_chosen() {
        let google = saved(&[("key", "g"), ("voice", "ja-JP-Neural2-B")]);
        // 同意していなければ、キーがあってもつながない（キーが空のワーカーは Irodori で読む）
        assert_eq!(key_and_voice(&worker_config(Service::Google, &google, false)).1, "");
        assert_eq!(key_and_voice(&worker_config(Service::Google, &google, true)).1, "g");
        // ElevenLabs は同意の対象ではない
        assert_eq!(key_and_voice(&worker_config(Service::ElevenLabs, &saved(&[("key", "xi")]), false)).1, "xi");
        // キーがない・Irodori を選んだ
        assert_eq!(key_and_voice(&worker_config(Service::OpenAi, &Stored::new(), true)).1, "");
        assert_eq!(key_and_voice(&worker_config(Service::Irodori, &google, true)).1, "");
        // 選んだサービスが同意待ちなら、画面にそう出す
        let all = |service: Service| if service == Service::Google { google.clone() } else { Stored::new() };
        assert!(services_state(Service::Google, all, false).needs_consent);
        assert!(!services_state(Service::Google, all, true).needs_consent);
        assert!(!services_state(Service::OpenAi, all, false).needs_consent);
    }

    #[test]
    fn each_service_saves_only_its_own_fields() {
        let typed: HashMap<String, String> =
            [("voice", " ja-JP-NanamiNeural "), ("region", "japaneast"), ("model", "x"), ("nelka", "")].iter().map(|(a, b)| (a.to_string(), b.to_string())).collect();
        let azure = to_save(Service::Azure, Some("az".into()), &typed, &Stored::new()).unwrap();
        assert_eq!(azure, saved(&[("key", "az"), ("region", "japaneast"), ("voice", "ja-JP-NanamiNeural")]));
        // キーを入れなければ今のキーのまま、空なら項目ごと消す
        assert_eq!(to_save(Service::Azure, None, &typed, &azure).unwrap().get("key").map(String::as_str), Some("az"));
        assert!(to_save(Service::Azure, Some("".into()), &typed, &azure).unwrap().is_empty());
        // 足りない・形が違う項目
        let no_region: HashMap<String, String> = [("voice".to_string(), "ja-JP-NanamiNeural".to_string())].into();
        assert!(to_save(Service::Azure, Some("az".into()), &no_region, &Stored::new()).is_err());
        assert!(to_save(Service::Google, Some("g".into()), &HashMap::new(), &Stored::new()).is_err());
        let bad: HashMap<String, String> = [("voice".to_string(), "<script>".to_string())].into();
        assert!(to_save(Service::OpenAi, Some("sk".into()), &bad, &Stored::new()).is_err());
        assert!(to_save(Service::OpenAi, Some("sk 1".into()), &HashMap::new(), &Stored::new()).is_err());
        // ElevenLabs は声の ID がなくてもよい（既定の声）
        assert_eq!(to_save(Service::ElevenLabs, Some("xi".into()), &HashMap::new(), &Stored::new()).unwrap(), saved(&[("key", "xi")]));
    }
}
