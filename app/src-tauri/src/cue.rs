use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State};

#[cfg(windows)]
mod silence;

#[derive(Default)]
pub struct Cue(Mutex<Session>);

#[derive(Default)]
struct Session {
    generation: u64,
    status: CueStatus,
}

#[derive(Clone, Copy, Default, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum CueStatus {
    #[default]
    Off,
    On,
    Unavailable,
}

#[tauri::command]
pub fn cue_status(cue: State<'_, Cue>) -> CueStatus {
    cue.0.lock().unwrap().status
}

#[tauri::command]
pub fn configure_cue(app: AppHandle, cue: State<'_, Cue>, topics: Option<Vec<String>>) {
    let topics = topics.filter(|topics| !topics.is_empty());
    let mut session = cue.0.lock().unwrap();
    session.generation += 1;
    let generation = session.generation;
    let _ = app.emit_to("main", "cue-topic", None::<&str>);
    session.status = if topics.is_some() {
        CueStatus::On
    } else {
        CueStatus::Off
    };
    let _ = app.emit("cue-status", session.status);
    drop(session);

    if let Some(topics) = topics {
        std::thread::spawn(move || {
            if monitor(&app, generation, &topics).is_err() {
                let cue = app.state::<Cue>();
                let mut session = cue.0.lock().unwrap();
                if session.generation == generation {
                    session.status = CueStatus::Unavailable;
                    let _ = app.emit_to("main", "cue-topic", None::<&str>);
                    let _ = app.emit("cue-status", session.status);
                }
            }
        });
    }
}

#[cfg(windows)]
fn monitor(
    app: &AppHandle,
    generation: u64,
    topics: &[String],
) -> Result<(), windows::core::Error> {
    use silence::{Notice, Silence};
    use std::time::{Duration, Instant};
    use windows::Win32::Media::Audio::{
        eCapture, eMultimedia, eRender, EDataFlow, Endpoints::IAudioMeterInformation,
        IMMDeviceEnumerator, MMDeviceEnumerator,
    };
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_ALL, COINIT_MULTITHREADED,
    };

    struct ComApartment;
    impl Drop for ComApartment {
        fn drop(&mut self) {
            unsafe { CoUninitialize() };
        }
    }

    // Windows のピーク値（0〜1）だけを読む。キャプチャ用ストリームは開かない。
    unsafe { CoInitializeEx(None, COINIT_MULTITHREADED).ok()? };
    let _apartment = ComApartment;
    let devices: IMMDeviceEnumerator =
        unsafe { CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)? };
    let meter = |flow: EDataFlow| -> windows::core::Result<IAudioMeterInformation> {
        unsafe {
            devices
                .GetDefaultAudioEndpoint(flow, eMultimedia)?
                .Activate(CLSCTX_ALL, None)
        }
    };
    let speakers = meter(eRender)?;
    let microphone = meter(eCapture)?;
    let mut silence = Silence::default();
    let mut next_topic = 0;
    let cue = app.state::<Cue>();
    loop {
        {
            let session = cue.0.lock().unwrap();
            if session.generation != generation {
                return Ok(());
            }
            let (output, input) = unsafe { (speakers.GetPeakValue()?, microphone.GetPeakValue()?) };
            match silence.sample(Instant::now(), output, input) {
                Some(Notice::Hide) => {
                    let _ = app.emit_to("main", "cue-topic", None::<&str>);
                }
                Some(Notice::Show) => {
                    let _ = app.emit_to("main", "cue-topic", Some(&topics[next_topic]));
                    next_topic = (next_topic + 1) % topics.len();
                }
                None => {}
            }
        }
        std::thread::sleep(Duration::from_millis(15));
    }
}

#[cfg(not(windows))]
fn monitor(_app: &AppHandle, _generation: u64, _topics: &[String]) -> Result<(), ()> {
    Err(())
}
