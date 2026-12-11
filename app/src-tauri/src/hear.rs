//! 声で話しかける（#569）。Ctrl+Alt+M を押しているあいだだけマイクの音を取り、離したら、この PC の中で文字にして、チャットに送る。
//! 文字起こしは sherpa-onnx と ReazonSpeech（日本語のモデル）。API キーもお金も使わず、音声は外へ送らない・ファイルに残さない。
//! モデル（約 150 MB）は、初めて使うときに Hugging Face からダウンロードする。決めた理由は docs/decisions/033-voice-input.md

use tauri::AppHandle;
use tauri_plugin_global_shortcut::{Code, Modifiers, Shortcut, ShortcutState};

use crate::messages::{send_to_body, show_state, AgentState, BodyCommand, Emotion};

/// 押しているあいだ話を聞くキー
pub const KEY: &str = "Ctrl+Alt+M";

pub fn shortcut() -> Shortcut {
    Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyM)
}

/// これより短い押し方は、押しまちがいとして何もしない（秒）
const SHORTEST: f32 = 0.3;

/// NEMU. のひとこと（吹き出し）
fn say(app: &AppHandle, text: &str, emotion: Emotion) {
    send_to_body(
        app,
        BodyCommand::Say {
            id: None,
            text: text.to_string(),
            emotion: Some(emotion),
        },
    );
}

/// キーを押した・離した
pub fn on_key(app: &AppHandle, state: ShortcutState) {
    if crate::tray::is_quitting() {
        return;
    }
    match state {
        ShortcutState::Pressed => {
            // NEMU. が話している途中でも、押したら読み上げを止めて聞く（#595）
            crate::voice::send(app, crate::voice::VoiceRequest::Stop);
            // マイクが開くまで 0.4 秒ほどかかる。「聞いているよ」は、開いて音を取りはじめてから出す（それより前の声は入らないため）
            let listening = app.clone();
            let ready = move || {
                crate::voice::stage(&listening, "聞いている");
                show_state(&listening, AgentState::Waiting, Some("聞いているよ（キーを離すと送るよ）"));
            };
            if engine::start(ready) {
                // 聞いているあいだに、文字起こしのモデルを読み込んでおく（はじめの 1 回だけ、数秒から十数秒かかる）
                let app = app.clone();
                std::thread::spawn(move || {
                    if engine::model_ready(&app) {
                        let _ = engine::recognizer(&app);
                    }
                });
            }
        }
        ShortcutState::Released => {
            let Some(recording) = engine::stop() else { return };
            crate::voice::stage(app, "文字にしている");
            let app = app.clone();
            std::thread::spawn(move || heard(&app, recording));
        }
    }
}

/// 離したあと：文字にして、チャットに送る
fn heard(app: &AppHandle, recording: engine::Recording) {
    let audio = match recording.finish() {
        Ok(audio) => audio,
        Err(e) => {
            eprintln!("マイクの音を取れなかった: {e}");
            show_state(app, AgentState::Idle, None);
            say(app, "マイクが見つからなかった…", Emotion::Sad);
            crate::voice::stage(app, "終わり");
            return;
        }
    };
    if audio.seconds() < SHORTEST {
        show_state(app, AgentState::Idle, None);
        say(app, &format!("{KEY} を押しているあいだに話してね"), Emotion::Neutral);
        crate::voice::stage(app, "終わり");
        return;
    }
    if !engine::model_ready(app) {
        show_state(app, AgentState::Working, Some("声を聞きとる準備をしているよ（はじめの 1 回だけ、約 150 MB）"));
        if let Err(e) = engine::download(app) {
            eprintln!("文字起こしのモデルをダウンロードできなかった: {e}");
            show_state(app, AgentState::Trouble, Some("声を聞きとる準備ができなかった（ネットにつながっているか見てね）"));
            crate::voice::stage(app, "終わり");
            return;
        }
    }
    let text = match engine::transcribe(app, &audio) {
        Ok(text) => text,
        Err(e) => {
            eprintln!("文字にできなかった: {e}");
            show_state(app, AgentState::Trouble, Some("声を文字にできなかった"));
            crate::voice::stage(app, "終わり");
            return;
        }
    };
    show_state(app, AgentState::Idle, None);
    if text.trim().is_empty() {
        say(app, "うまく聞きとれなかった…もう一回言って？", Emotion::Sad);
        crate::voice::stage(app, "終わり");
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Err(e) = crate::chat::send_heard(app.clone(), text).await {
            crate::voice::stage(&app, "終わり");
            say(&app, &e, Emotion::Neutral);
        }
    });
}

#[cfg(windows)]
mod engine {
    use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
    use cpal::{FromSample, SampleFormat, SizedSample};
    use sha2::{Digest, Sha256};
    use sherpa_onnx::{OfflineRecognizer, OfflineRecognizerConfig, OfflineTransducerModelConfig};
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Arc, Mutex};
    use std::thread::JoinHandle;
    use std::time::{Duration, Instant};
    use tauri::{AppHandle, Manager};

    /// ReazonSpeech k2 v2（Apache-2.0）。中身が変わらないように、版（コミット）を決めてダウンロードし、sha256 を確かめる
    const REPO: &str = "https://huggingface.co/reazon-research/reazonspeech-k2-v2/resolve/291488c8151be24d7da4bf7af26e533fad96e407";
    const FILES: [(&str, &str); 4] = [
        ("encoder-epoch-99-avg-1.int8.onnx", "2c7bd08a8a99f9ddd0d9e458456577b1f6279214e51426f114f9eced44c54e1d"),
        ("decoder-epoch-99-avg-1.int8.onnx", "8f0bff94d38797b03b762634ed03211a8e303d06cc4603cdd0cf4199d6eb1485"),
        ("joiner-epoch-99-avg-1.int8.onnx", "49cc7ea1d3d35a40a27442db5e89996da64bf0e683a903dce76e99e57a12e4de"),
        ("tokens.txt", "2c3ac659818a48a0c04010e0593bbc4d7c8a24a054340b01131499c05fd52def"),
    ];
    /// 押しっぱなしでも、これより長くは聞かない
    const LONGEST: Duration = Duration::from_secs(60);

    pub struct Audio {
        samples: Vec<f32>,
        rate: u32,
    }

    impl Audio {
        pub fn seconds(&self) -> f32 {
            self.samples.len() as f32 / self.rate.max(1) as f32
        }
    }

    pub struct Recording {
        stop: Arc<AtomicBool>,
        thread: JoinHandle<Result<Audio, String>>,
    }

    impl Recording {
        pub fn finish(self) -> Result<Audio, String> {
            self.stop.store(true, Ordering::SeqCst);
            self.thread.join().map_err(|_| "録音が止まった".to_string())?
        }
    }

    static RECORDING: Mutex<Option<Recording>> = Mutex::new(None);
    static RECOGNIZER: Mutex<Option<Arc<OfflineRecognizer>>> = Mutex::new(None);
    static DOWNLOADING: Mutex<()> = Mutex::new(());

    /// 録音を始める。もう録っていれば false（キーを押しっぱなしにすると、押したが何度も届くため）
    pub fn start(ready: impl FnOnce() + Send + 'static) -> bool {
        let mut slot = RECORDING.lock().unwrap_or_else(|e| e.into_inner());
        if slot.is_some() {
            return false;
        }
        let stop = Arc::new(AtomicBool::new(false));
        let flag = stop.clone();
        let thread = std::thread::spawn(move || record(&flag, ready));
        *slot = Some(Recording { stop, thread });
        true
    }

    pub fn stop() -> Option<Recording> {
        RECORDING.lock().unwrap_or_else(|e| e.into_inner()).take()
    }

    /// 既定のマイクから、止めるまで取る（いくつかのチャンネルは平均して 1 つにする）。マイクは止めたら閉じる
    fn record(stop: &AtomicBool, ready: impl FnOnce()) -> Result<Audio, String> {
        let device = cpal::default_host().default_input_device().ok_or("マイクがない")?;
        let supported = device.default_input_config().map_err(|e| e.to_string())?;
        let channels = supported.channels().max(1) as usize;
        let rate = supported.sample_rate();
        let config = supported.config();
        let buffer = Arc::new(Mutex::new(Vec::<f32>::new()));
        let stream = match supported.sample_format() {
            SampleFormat::F32 => open::<f32>(&device, config, channels, buffer.clone()),
            SampleFormat::I16 => open::<i16>(&device, config, channels, buffer.clone()),
            SampleFormat::I32 => open::<i32>(&device, config, channels, buffer.clone()),
            SampleFormat::U16 => open::<u16>(&device, config, channels, buffer.clone()),
            other => return Err(format!("このマイクの形式（{other:?}）は読めない")),
        }?;
        stream.play().map_err(|e| e.to_string())?;
        ready();
        let since = Instant::now();
        while !stop.load(Ordering::SeqCst) && since.elapsed() < LONGEST {
            std::thread::sleep(Duration::from_millis(20));
        }
        drop(stream);
        let samples = std::mem::take(&mut *buffer.lock().unwrap_or_else(|e| e.into_inner()));
        Ok(Audio { samples, rate })
    }

    fn open<T>(device: &cpal::Device, config: cpal::StreamConfig, channels: usize, buffer: Arc<Mutex<Vec<f32>>>) -> Result<cpal::Stream, String>
    where
        T: SizedSample + Send + 'static,
        f32: FromSample<T>,
    {
        device
            .build_input_stream::<T, _, _>(
                config,
                move |data: &[T], _| {
                    let mut buffer = buffer.lock().unwrap_or_else(|e| e.into_inner());
                    for frame in data.chunks(channels) {
                        let sum: f32 = frame.iter().map(|&s| f32::from_sample_(s)).sum();
                        buffer.push(sum / frame.len() as f32);
                    }
                },
                |e| eprintln!("マイクの音を取れなかった: {e}"),
                None,
            )
            .map_err(|e| e.to_string())
    }

    fn model_dir(app: &AppHandle) -> Option<PathBuf> {
        Some(app.path().app_data_dir().ok()?.join("hear").join("reazonspeech-k2-v2"))
    }

    /// モデルがそろっているか（ダウンロードを終えたものだけが、この名前で置かれる）
    pub fn model_ready(app: &AppHandle) -> bool {
        model_dir(app).is_some_and(|dir| FILES.iter().all(|(name, _)| dir.join(name).is_file()))
    }

    fn sha256(path: &Path) -> Result<String, String> {
        use std::io::Read;
        let mut file = std::fs::File::open(path).map_err(|e| e.to_string())?;
        let mut hasher = Sha256::new();
        let mut chunk = vec![0u8; 1 << 20];
        loop {
            let read = file.read(&mut chunk).map_err(|e| e.to_string())?;
            if read == 0 {
                break;
            }
            hasher.update(&chunk[..read]);
        }
        Ok(hasher.finalize().iter().map(|b| format!("{b:02x}")).collect())
    }

    /// モデルをダウンロードする（Windows に入っている curl.exe）。途中のファイルは .part にしておき、sha256 が合ったものだけ名前を戻す
    pub fn download(app: &AppHandle) -> Result<(), String> {
        download_to(&model_dir(app).ok_or("アプリのデータのフォルダがない")?)
    }

    fn download_to(dir: &Path) -> Result<(), String> {
        let _only_one = DOWNLOADING.lock().unwrap_or_else(|e| e.into_inner());
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        for (name, hash) in FILES {
            let path = dir.join(name);
            if path.is_file() {
                continue;
            }
            let part = dir.join(format!("{name}.part"));
            let mut command = std::process::Command::new("curl.exe");
            command
                .args(["--location", "--fail", "--silent", "--show-error", "--retry", "2", "--output"])
                .arg(&part)
                .arg(format!("{REPO}/{name}"));
            {
                use std::os::windows::process::CommandExt;
                command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
            }
            let output = command.output().map_err(|e| format!("curl.exe を動かせない: {e}"))?;
            if !output.status.success() {
                let _ = std::fs::remove_file(&part);
                return Err(format!("{name}: {}", String::from_utf8_lossy(&output.stderr).trim()));
            }
            if sha256(&part)? != hash {
                let _ = std::fs::remove_file(&part);
                return Err(format!("{name} の中身が合わない"));
            }
            std::fs::rename(&part, &path).map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    /// 文字起こしの道具（はじめの 1 回だけ読み込み、あとは使い回す）
    pub fn recognizer(app: &AppHandle) -> Result<Arc<OfflineRecognizer>, String> {
        recognizer_at(&model_dir(app).ok_or("アプリのデータのフォルダがない")?)
    }

    fn recognizer_at(dir: &Path) -> Result<Arc<OfflineRecognizer>, String> {
        let mut slot = RECOGNIZER.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(recognizer) = slot.as_ref() {
            return Ok(recognizer.clone());
        }
        let file = |name: &str| Some(dir.join(name).to_string_lossy().into_owned());
        let mut config = OfflineRecognizerConfig::default();
        config.model_config.transducer = OfflineTransducerModelConfig {
            encoder: file(FILES[0].0),
            decoder: file(FILES[1].0),
            joiner: file(FILES[2].0),
        };
        config.model_config.tokens = file(FILES[3].0);
        // 2 本で 14 秒の文が 0.4 秒ほど。NEMU. の体を描く分を残す
        config.model_config.num_threads = 2;
        let recognizer = Arc::new(OfflineRecognizer::create(&config).ok_or("文字起こしのモデルを読み込めなかった")?);
        *slot = Some(recognizer.clone());
        Ok(recognizer)
    }

    pub fn transcribe(app: &AppHandle, audio: &Audio) -> Result<String, String> {
        let recognizer = recognizer(app)?;
        transcribe_with(&recognizer, audio)
    }

    fn transcribe_with(recognizer: &OfflineRecognizer, audio: &Audio) -> Result<String, String> {
        let stream = recognizer.create_stream();
        // モデルは 16 kHz。ほかの速さは sherpa-onnx が変換する
        stream.accept_waveform(audio.rate as i32, &audio.samples);
        recognizer.decode(&stream);
        Ok(stream.get_result().map(|r| r.text).unwrap_or_default().trim().to_string())
    }

    /// TUF などの Windows で、ネットとマイクを使って確かめる（ふだんのテストでは動かさない）：
    /// `NEMU_HEAR_TEST_WAV=<16 kHz の日本語の wav> cargo test hear -- --ignored --nocapture`
    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        #[ignore]
        fn downloads_the_model_and_transcribes_japanese() {
            let dir = std::env::temp_dir().join("nemu-hear-test");
            let since = Instant::now();
            download_to(&dir).expect("ダウンロード");
            println!("ダウンロード：{:.1} 秒", since.elapsed().as_secs_f32());
            let since = Instant::now();
            let recognizer = recognizer_at(&dir).expect("読み込み");
            println!("読み込み：{:.1} 秒", since.elapsed().as_secs_f32());
            let wav = std::env::var("NEMU_HEAR_TEST_WAV").expect("NEMU_HEAR_TEST_WAV");
            let wave = sherpa_onnx::Wave::read(&wav).expect("wav");
            let audio = Audio { samples: wave.samples().to_vec(), rate: wave.sample_rate() as u32 };
            let since = Instant::now();
            let text = transcribe_with(&recognizer, &audio).expect("文字起こし");
            println!("{:.1} 秒の音声を {:.2} 秒で：{text}", audio.seconds(), since.elapsed().as_secs_f32());
            assert!(!text.is_empty());
        }

        #[test]
        #[ignore]
        fn records_from_the_default_microphone() {
            let stop = Arc::new(AtomicBool::new(false));
            let flag = stop.clone();
            let thread = std::thread::spawn(move || record(&flag, || println!("マイクが開いた")));
            std::thread::sleep(Duration::from_secs(2));
            let audio = Recording { stop, thread }.finish().expect("録音");
            let peak = audio.samples.iter().fold(0f32, |m, s| m.max(s.abs()));
            println!("{:.1} 秒、{} Hz、いちばん大きい音 {peak:.3}", audio.seconds(), audio.rate);
            assert!(audio.seconds() > 1.5);
        }
    }
}

/// Windows のほか（開発で cargo check するとき）は、何もしない
#[cfg(not(windows))]
mod engine {
    use tauri::AppHandle;

    pub struct Audio;
    impl Audio {
        pub fn seconds(&self) -> f32 {
            0.0
        }
    }
    pub struct Recording;
    impl Recording {
        pub fn finish(self) -> Result<Audio, String> {
            Err("声で話しかけるのは Windows だけ".into())
        }
    }
    pub fn start(_ready: impl FnOnce() + Send + 'static) -> bool {
        false
    }
    pub fn stop() -> Option<Recording> {
        None
    }
    pub fn model_ready(_: &AppHandle) -> bool {
        false
    }
    pub fn download(_: &AppHandle) -> Result<(), String> {
        Err("声で話しかけるのは Windows だけ".into())
    }
    pub fn recognizer(_: &AppHandle) -> Result<(), String> {
        Err("声で話しかけるのは Windows だけ".into())
    }
    pub fn transcribe(_: &AppHandle, _: &Audio) -> Result<String, String> {
        Err("声で話しかけるのは Windows だけ".into())
    }
}

#[cfg(test)]
mod key_tests {
    use super::*;

    /// 表示する KEY と、実際に登録するキーがずれないように（#569 で Ctrl+Alt+M に変えたとき、登録だけ古いままだった）
    #[test]
    fn registered_key_matches_the_shown_key() {
        assert_eq!(KEY.parse::<Shortcut>().unwrap(), shortcut());
        assert_eq!(crate::shortcut::KEY.parse::<Shortcut>().unwrap(), crate::shortcut::shortcut());
    }
}
