mod bridge;
mod test_window;

use enigo::{Button, Coordinate, Direction, Enigo, Mouse, Settings};
use rmcp::{
    ErrorData, ServiceExt, handler::server::wrapper::Parameters, schemars, tool, tool_router,
};
use serde::{Deserialize, Serialize};
use std::{
    fs::{File, OpenOptions},
    io::{self, Write},
    path::PathBuf,
    sync::{Mutex, OnceLock},
    thread,
    time::{Duration, Instant},
};
use uiautomation::{UIAutomation, types::Handle};

static LOG: OnceLock<(Instant, Mutex<File>)> = OnceLock::new();

fn record(event: &str, details: &str) -> io::Result<()> {
    let (start, file) = LOG.get().expect("log initialized before serving");
    let mut file = file
        .lock()
        .map_err(|error| io::Error::other(error.to_string()))?;
    writeln!(file, "{} us {event} {details}", start.elapsed().as_micros())?;
    file.flush()
}

#[derive(Debug, Deserialize, Serialize, PartialEq, schemars::JsonSchema)]
struct Target {
    name: String,
    x: i32,
    y: i32,
}

fn read_targets(window: &test_window::TestWindow) -> Result<Vec<(usize, Target)>, ErrorData> {
    let automation = UIAutomation::new().map_err(tool_error)?;
    window
        .buttons()
        .into_iter()
        .enumerate()
        .map(|(index, handle)| {
            let element = automation
                .element_from_handle(Handle::from(handle))
                .map_err(tool_error)?;
            let bounds = element.get_bounding_rectangle().map_err(tool_error)?;
            if bounds.get_width() <= 0
                || bounds.get_height() <= 0
                || element.is_offscreen().map_err(tool_error)?
            {
                return Err(tool_error("The test button is not visible."));
            }
            Ok((
                index,
                Target {
                    name: element.get_name().map_err(tool_error)?,
                    x: bounds.get_left() + bounds.get_width() / 2,
                    y: bounds.get_top() + bounds.get_height() / 2,
                },
            ))
        })
        .collect()
}

fn tool_error(error: impl std::fmt::Display) -> ErrorData {
    ErrorData::internal_error(error.to_string(), None)
}

#[derive(Default)]
struct Hand {
    trial: Mutex<Option<Trial>>,
    overlay: Option<PathBuf>,
    sequence: bool,
}

struct Trial {
    window: test_window::TestWindow,
    observed: Vec<Target>,
}

#[tool_router(server_handler)]
impl Hand {
    #[tool(
        description = "Open the local test window and read its button names and physical pixel centers through Windows UI Automation."
    )]
    fn inspect_test_window(&self) -> Result<String, ErrorData> {
        let mut state = self.trial.lock().map_err(tool_error)?;
        if state.is_none() {
            *state = Some(Trial {
                window: test_window::TestWindow::open(self.sequence).map_err(tool_error)?,
                observed: Vec::new(),
            });
        }
        let trial = state.as_mut().expect("test window initialized");
        trial.observed = read_targets(&trial.window)?
            .into_iter()
            .map(|(_, target)| target)
            .collect();
        let observation = serde_json::to_string(&trial.observed).map_err(tool_error)?;
        record("screen_read", &observation).map_err(tool_error)?;
        Ok(observation)
    }

    #[tool(
        description = "Perform a physical click on a button in the local test window. Pass its exact name, x and y from the latest inspect_test_window call. Inspect the screen again after each click. The window acknowledges the coordinates before input."
    )]
    fn click_test_button(
        &self,
        Parameters(target): Parameters<Target>,
    ) -> Result<String, ErrorData> {
        let mut state = self.trial.lock().map_err(tool_error)?;
        let trial = state
            .as_mut()
            .ok_or_else(|| tool_error("Inspect the test window first."))?;
        if !trial.observed.contains(&target) {
            return Err(tool_error(
                "Inspect the current screen before selecting a button.",
            ));
        }
        let window = &trial.window;
        let (index, _) = read_targets(window)?
            .into_iter()
            .find(|(_, current)| current == &target)
            .ok_or_else(|| {
                tool_error("Button name or coordinates changed. Inspect the test window again.")
            })?;
        window
            .verify_hit(index, target.x, target.y)
            .map_err(tool_error)?;

        let mut mouse = Enigo::new(&Settings::default()).map_err(tool_error)?;
        let (width, height) = mouse.main_display().map_err(tool_error)?;
        if !(0..width).contains(&target.x) || !(0..height).contains(&target.y) {
            return Err(tool_error("Keep the test window on the primary display."));
        }

        window.notify_plan(target.x, target.y).map_err(tool_error)?;
        if let Some(overlay) = &self.overlay {
            if overlay.join("press.json").exists() {
                return Err(tool_error(
                    "This overlay run has already attempted a press.",
                ));
            }
            bridge::wait_for(overlay, "overlay-ready", Duration::from_secs(1))
                .map_err(tool_error)?;
            bridge::publish(
                overlay,
                "press.json",
                &serde_json::to_vec(&target).map_err(tool_error)?,
            )
            .map_err(tool_error)?;
            record(
                "plan_sent_to_nemu",
                &format!("x={} y={}", target.x, target.y),
            )
            .map_err(tool_error)?;
            bridge::wait_for(overlay, "touched", Duration::from_secs(25)).map_err(tool_error)?;
            record("nemu_touched", &target.name).map_err(tool_error)?;
        }

        trial.observed.clear();
        let clicked = send_click(window, &mut mouse, index, &target);
        if let Some(overlay) = &self.overlay {
            let outcome: &[u8] = if clicked.is_ok() {
                b"clicked"
            } else {
                b"aborted"
            };
            bridge::publish(overlay, "release", outcome).map_err(tool_error)?;
            clicked?;
            bridge::wait_for(overlay, "landed", Duration::from_secs(7)).map_err(tool_error)?;
            record("nemu_landed", &target.name).map_err(tool_error)?;
            return Ok(format!(
                "NEMU. touched ({}, {}), the test window received the click on {}, and NEMU. landed.",
                target.x, target.y, target.name
            ));
        }
        clicked?;
        Ok(format!(
            "The test window received the plan and then the click on {} at ({}, {}).",
            target.name, target.x, target.y
        ))
    }
}

fn send_click(
    window: &test_window::TestWindow,
    mouse: &mut Enigo,
    index: usize,
    target: &Target,
) -> Result<(), ErrorData> {
    mouse
        .move_mouse(target.x, target.y, Coordinate::Abs)
        .map_err(tool_error)?;
    let (x, y) = mouse.location().map_err(tool_error)?;
    window.verify_hit(index, x, y).map_err(tool_error)?;
    if (x - target.x).abs() > 1 || (y - target.y).abs() > 1 {
        return Err(tool_error("The cursor did not reach the planned position."));
    }
    let previous_count = window.click_count();
    window
        .begin_click(index, &target.name)
        .map_err(tool_error)?;
    mouse
        .button(Button::Left, Direction::Click)
        .map_err(tool_error)?;

    let deadline = Instant::now() + Duration::from_secs(2);
    while window.click_count() == previous_count && Instant::now() < deadline {
        thread::sleep(Duration::from_millis(10));
    }
    if window.click_count() == previous_count {
        return Err(tool_error(
            "The test window did not confirm the click. Restart the run to try again.",
        ));
    }
    Ok(())
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    test_window::initialize_dpi()?;
    let log_path = match std::env::args_os().nth(1) {
        Some(path) => path.into(),
        None => {
            std::env::current_exe()?.with_file_name(format!("click-{}.log", std::process::id()))
        }
    };
    let file = OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(&log_path)?;
    LOG.set((Instant::now(), Mutex::new(file)))
        .expect("initialize the log once");
    record("mcp_started", "")?;
    let mode = std::env::args_os().nth(2);
    let sequence = mode.as_deref().is_some_and(|value| value == "--sequence");
    let hand = Hand {
        overlay: mode.filter(|_| !sequence).map(PathBuf::from),
        sequence,
        ..Hand::default()
    };
    let server = hand.serve(rmcp::transport::stdio()).await?;
    server.waiting().await?;
    Ok(())
}
