#[path = "../../src/bridge.rs"]
mod bridge;
#[path = "../../../../app/src-tauri/src/cursor.rs"]
mod cursor;
#[path = "../../../../app/src-tauri/src/messages.rs"]
#[allow(dead_code)]
mod messages;
#[path = "../../../../app/src-tauri/src/stage.rs"]
mod stage;

use messages::{send_to_body, BodyCommand, BodyEvent, Emotion};
use std::{
    error::Error,
    io,
    path::{Path, PathBuf},
    sync::mpsc,
    time::{Duration, Instant},
};
use tauri::{Manager, State, WebviewWindow};

const PRESS_ID: u32 = 1;
type Result<T> = std::result::Result<T, Box<dyn Error>>;

#[derive(serde::Deserialize)]
struct Point {
    x: i32,
    y: i32,
}

#[tauri::command]
fn body_event(events: State<'_, mpsc::Sender<BodyEvent>>, event: BodyEvent) {
    let _ = events.send(event);
}

fn wait_for_event(
    events: &mpsc::Receiver<BodyEvent>,
    timeout: Duration,
    matches: impl Fn(BodyEvent) -> Result<bool>,
) -> Result<()> {
    let deadline = Instant::now() + timeout;
    loop {
        if matches(events.recv_timeout(deadline.saturating_duration_since(Instant::now()))?)? {
            return Ok(());
        }
    }
}

fn run_trial(
    window: &WebviewWindow,
    directory: &Path,
    events: &mpsc::Receiver<BodyEvent>,
) -> Result<()> {
    wait_for_event(events, Duration::from_secs(20), |event| {
        Ok(matches!(event, BodyEvent::Ready))
    })?;
    bridge::publish(directory, "overlay-ready", b"")?;

    let point: Point = serde_json::from_slice(&bridge::wait_for(
        directory,
        "press.json",
        Duration::from_secs(900),
    )?)?;
    let position = window.inner_position()?;
    let size = window.inner_size()?;
    let x = f64::from(point.x) - f64::from(position.x);
    let y = f64::from(point.y) - f64::from(position.y);
    if !(0.0..f64::from(size.width)).contains(&x) || !(0.0..f64::from(size.height)).contains(&y) {
        return Err(io::Error::other("The click is outside the NEMU. overlay.").into());
    }
    let scale = window.scale_factor()?;
    let app = window.app_handle();
    send_to_body(
        app,
        BodyCommand::PressAt {
            id: Some(PRESS_ID),
            x: x / scale,
            y: y / scale,
        },
    );

    wait_for_event(events, Duration::from_secs(22), |event| match event {
        BodyEvent::Touched { id: PRESS_ID } => Ok(true),
        BodyEvent::Done { id: PRESS_ID, .. } => {
            Err(io::Error::other("NEMU. stopped before touching the target.").into())
        }
        _ => Ok(false),
    })?;
    window.set_ignore_cursor_events(true)?;
    bridge::publish(directory, "touched", b"")?;

    let release = bridge::wait_for(directory, "release", Duration::from_secs(4));
    send_to_body(app, BodyCommand::Release { id: PRESS_ID });
    let outcome = release?;
    wait_for_event(events, Duration::from_secs(6), |event| match event {
        BodyEvent::Done {
            id: PRESS_ID,
            interrupted: false,
        } => Ok(true),
        BodyEvent::Done {
            id: PRESS_ID,
            interrupted: true,
        } => Err(io::Error::other("NEMU. was interrupted before landing.").into()),
        _ => Ok(false),
    })?;
    bridge::publish(directory, "landed", b"")?;
    if outcome == b"clicked" {
        send_to_body(
            app,
            BodyCommand::Say {
                id: None,
                text: "押したよ！".into(),
                emotion: Some(Emotion::Happy),
            },
        );
    }
    Ok(())
}

fn main() -> Result<()> {
    let directory = std::env::args_os()
        .nth(1)
        .map(PathBuf::from)
        .filter(|path| path.is_dir())
        .ok_or_else(|| io::Error::other("Pass a new run directory as the first argument."))?;
    let (sender, receiver) = mpsc::channel();
    tauri::Builder::default()
        .manage(sender)
        .invoke_handler(tauri::generate_handler![body_event, stage::stage_info])
        .setup(move |app| {
            let window = app.get_webview_window("main").expect("main overlay window");
            window.set_ignore_cursor_events(true)?;
            stage::place(&window)?;
            window.show()?;
            cursor::watch(window.clone());
            std::thread::spawn(move || {
                if let Err(error) = run_trial(&window, &directory, &receiver) {
                    let _ =
                        bridge::publish(&directory, "overlay-error", error.to_string().as_bytes());
                    eprintln!("Coordinate test failed: {error}");
                }
            });
            Ok(())
        })
        .run(tauri::generate_context!())?;
    Ok(())
}
