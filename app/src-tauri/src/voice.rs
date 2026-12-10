//! NEMU. の声（#343）。この PC の Irodori-TTS で読み上げるワーカー（voice/irodori_voice.py）を、アプリで 1 つだけ動かす。
//! Irodori の環境がない PC では何もしない（吹き出しとチャットは、文字だけになる）。docs/voice.md

use serde::{Deserialize, Serialize};
use std::{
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
    /// 次の返事が始まる（前の返事の読み上げは続ける）
    ChatNext,
    ChatDelta { text: String },
    ChatFinish { text: String },
    ChatStop,
    Stop,
    /// 記録を消す。読み上げの待ちと、覚えている音声も捨てる
    Forget,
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
        .stdout(log.try_clone()?)
        .stderr(log);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    command.spawn()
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
        if worker.is_none() && matches!(request, VoiceRequest::Warm | VoiceRequest::Bubble { .. } | VoiceRequest::ChatStart | VoiceRequest::ChatNext) {
            if let Some(root) = runtime_root(app) {
                *worker = Some(start_worker(app, &root).map_err(|error| error.to_string())?);
            }
        }
        if let Some(stdin) = worker.as_mut().and_then(|child| child.stdin.as_mut()) {
            let mut message = serde_json::to_vec(&request).map_err(|error| error.to_string())?;
            message.push(b'\n');
            stdin.write_all(&message).map_err(|error| error.to_string())?;
        }
        Ok(())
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

/// チャットの返事のうち、声のある子（ネム）のものだけを送る
pub fn chat(app: &AppHandle, owner: Owner, request: VoiceRequest) {
    if owner == Owner::Nemu {
        send(app, request);
    }
}
