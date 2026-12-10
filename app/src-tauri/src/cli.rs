//! AI の CLI（Claude Code・Codex）。チャット（`chat/`）と、PC の操作を任せる（`ai/`）で、同じ名前・同じ探し方を使う（外部監査⑱）。
//! どちらも、使う人がこの PC に入れて、自分のアカウントでログインしておく。

use std::path::PathBuf;
use std::process::Command;
use std::sync::OnceLock;

use serde::{Deserialize, Serialize};

use crate::chrome::hidden;

/// 頭脳の CLI（claude・codex）を起動するコマンドを作る（黒いコンソールのウィンドウを出さない）。
/// NEMU. を Claude Code の中（Remote Control のシェルなど）から起動したときに、その Claude Code の環境変数が
/// CLI に伝わらないようにする。伝わると、CLI が自分を「中の Claude Code」と思い、フルアクセスにならなかったり、
/// 使う人の PC にない道具が出てきたりする。ログイン（~/.claude の認証）・ANTHROPIC_ で始まるもの・プロキシはそのまま
pub fn command(exe: impl AsRef<std::ffi::OsStr>) -> Command {
    let mut command = hidden(Command::new(exe));
    for (key, _) in std::env::vars_os() {
        if key.to_str().is_some_and(host_var) {
            command.env_remove(key);
        }
    }
    command
}

/// 外側の Claude Code が置く環境変数か
pub fn host_var(key: &str) -> bool {
    key.starts_with("CLAUDE") || key.starts_with("CCR_") || matches!(key, "AI_AGENT" | "SESSION_INGRESS_URL" | "DOCUMENTS_MCP_SCRATCH_ROOT")
}

/// どの AI の CLI か
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Brain {
    Claude,
    Codex,
}

/// 頭脳の候補（選ばれていなければ、この順で入っているものを使う）
pub const BRAINS: [Brain; 2] = [Brain::Claude, Brain::Codex];

/// 1 回の会話・作業に使う設定。effort が None のときは CLI に任せる。
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Setup {
    pub model: Option<String>,
    pub effort: Option<String>,
}

/// Claude Code は利用上限でも subtype=success を返すことがある。
pub fn claude_result_is_error(result: &serde_json::Value) -> bool {
    result["is_error"] == true || result["subtype"] != "success"
}

impl Setup {
    /// 実際に使う設定：モデルを選んでいなければ、その頭脳の既定（`Brain::default_setup`）のモデルとエフォートで埋める。
    /// チャット（`chat::reply`）と eval（`chat/eval.rs`）で同じものを使う
    pub fn resolved(mut self, brain: Brain) -> Setup {
        if self.model.is_none() {
            let defaults = brain.default_setup();
            self.model = defaults.model;
            self.effort = self.effort.or(defaults.effort);
        }
        self
    }

    /// Claude Code と codex exec に、同じ選択を各 CLI の引数で渡す。
    pub fn apply_cli_args(&self, command: &mut Command, brain: Brain) {
        if let Some(model) = &self.model {
            command.arg("--model").arg(model);
        }
        if let Some(effort) = &self.effort {
            match brain {
                Brain::Claude => command.arg("--effort").arg(effort),
                Brain::Codex => command.arg("-c").arg(format!("model_reasoning_effort={effort}")),
            };
        }
    }
}

impl Brain {
    pub fn default_setup(self) -> Setup {
        let model = match self {
            Brain::Claude => "opus",
            Brain::Codex => "gpt-6.2-sol",
        };
        Setup { model: Some(model.into()), effort: Some("high".into()) }
    }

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

#[cfg(test)]
mod tests {
    #[test]
    fn leaves_out_the_outer_claude_code() {
        assert!(super::host_var("CLAUDECODE") && super::host_var("CLAUDE_CODE_ENTRYPOINT") && super::host_var("CCR_TOKEN"));
        assert!(!super::host_var("ANTHROPIC_API_KEY") && !super::host_var("HTTPS_PROXY") && !super::host_var("PATH"));
        // 外側の Claude Code の環境変数は、CLI に渡さない（消すと決めたものとして、コマンドに残る）
        let command = super::command("claude");
        let removed: Vec<_> = command.get_envs().filter(|(_, v)| v.is_none()).map(|(k, _)| k.to_string_lossy().into_owned()).collect();
        for (key, _) in std::env::vars() {
            assert_eq!(removed.contains(&key), super::host_var(&key), "{key}");
        }
    }
}
