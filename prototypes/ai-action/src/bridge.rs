use std::{
    fs, io,
    path::Path,
    thread,
    time::{Duration, Instant},
};

pub fn publish(directory: &Path, name: &str, contents: &[u8]) -> io::Result<()> {
    let draft = directory.join(format!("{name}.writing"));
    fs::write(&draft, contents)?;
    fs::rename(draft, directory.join(name))
}

pub fn wait_for(directory: &Path, name: &str, timeout: Duration) -> io::Result<Vec<u8>> {
    let deadline = Instant::now() + timeout;
    loop {
        match fs::read(directory.join(name)) {
            Ok(data) => return Ok(data),
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(error) => return Err(error),
        }
        if let Ok(error) = fs::read_to_string(directory.join("overlay-error")) {
            return Err(io::Error::other(error));
        }
        if Instant::now() >= deadline {
            return Err(io::Error::new(
                io::ErrorKind::TimedOut,
                format!("Timed out waiting for {name}"),
            ));
        }
        thread::sleep(Duration::from_millis(10));
    }
}
