//! AI の CLI（Claude Code・Codex）。チャット（`chat.rs`）と、PC の操作を任せる（`ai.rs`）で、同じ名前・同じ探し方を使う（外部監査⑱）。
//! どちらも、使う人がこの PC に入れて、自分のアカウントでログインしておく。

use std::path::PathBuf;
use std::process::Command;
use std::sync::OnceLock;

use serde::{Deserialize, Serialize};

use crate::chrome::hidden;

/// どの AI の CLI か
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Brain {
    Claude,
    Codex,
}

/// 頭脳の候補（選ばれていなければ、この順で入っているものを使う）
pub const BRAINS: [Brain; 2] = [Brain::Claude, Brain::Codex];

impl Brain {
    /// 使う人に見せる名前
    pub fn label(self) -> &'static str {
        match self {
            Brain::Claude => "Claude Code",
            Brain::Codex => "Codex",
        }
    }

    /// CLI の場所。PATH の中と、よく入る場所（Claude Code のインストーラー・Codex のデスクトップアプリ）を探す
    pub fn find(self) -> Option<PathBuf> {
        let (names, extra): (&[&str], Vec<PathBuf>) = match self {
            Brain::Claude => (
                &["claude.exe", "claude.cmd", "claude"],
                vec![home().join(".local").join("bin").join("claude.exe")],
            ),
            Brain::Codex => (&["codex.exe", "codex.cmd", "codex"], codex_app().to_vec()),
        };
        let path = std::env::var_os("PATH").unwrap_or_default();
        std::env::split_paths(&path)
            .flat_map(|dir| names.iter().map(move |name| dir.join(name)))
            .chain(extra)
            .find(|p| p.is_file())
    }
}

/// Codex のデスクトップアプリに入っている CLI の場所（#36 の試作と同じ探し方）。
/// PowerShell を起動するので遅い。アプリを起動しているあいだは変わらないので、1 回だけ調べる
fn codex_app() -> &'static [PathBuf] {
    static FOUND: OnceLock<Vec<PathBuf>> = OnceLock::new();
    FOUND.get_or_init(|| {
        if !cfg!(windows) {
            return Vec::new();
        }
        let Ok(output) = hidden(Command::new("powershell.exe"))
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                "(Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1).InstallLocation",
            ])
            .output()
        else {
            return Vec::new();
        };
        let dir = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if dir.is_empty() {
            return Vec::new();
        }
        vec![PathBuf::from(dir).join(r"app\resources\codex.exe")]
    })
}

fn home() -> PathBuf {
    PathBuf::from(
        std::env::var_os("USERPROFILE")
            .or_else(|| std::env::var_os("HOME"))
            .unwrap_or_default(),
    )
}
