//! eval（`crate::eval`、#359）から、チャットと同じ NEMU.の頭脳を画面なしで動かす。
//! 指示（性格・記憶）・道具・CLI の起動のしかたは `reply` と同じものを使う。違うのは次の3つだけ：
//! - 画面がないので、返事の途中は流さず、道具の確認はフルアクセスモードの既定（オン）と同じに許す
//! - CLI とやりとりした行を、時刻つきで `trace` のファイルに残す
//! - `use_pc`（PC の操作を任せる）は、アプリがないので「PC を操作できない」と返る

use std::io::Write;
use std::path::{Path, PathBuf};

use serde_json::json;

use super::{Agent, Setup};
use crate::cli::Brain;
use crate::memory;

/// 画面なしの会話。`say` で話しかけ、`restart` で会話を終えて（日記に残して）起動し直す
pub struct Session {
    brain: Brain,
    setup: Setup,
    trace: PathBuf,
    agent: Option<Agent>,
}

impl Session {
    /// `setup` は選ばなかったところをチャットと同じ既定で埋めて使う（`Setup::resolved`）
    pub fn new(brain: Brain, setup: Setup, trace: &Path) -> Self {
        Session {
            brain,
            setup: setup.resolved(brain),
            trace: trace.to_path_buf(),
            agent: None,
        }
    }

    /// 1回話しかけて、返事の本文と「途中で止まったか」を返す（`chat::reply` と同じ流れ）
    pub fn say(&mut self, text: &str) -> Result<(String, bool), String> {
        // 前の CLI が終わっていたら（止めたときにサブエージェントごと終わらせた、など）起動し直す
        if self.agent.as_mut().is_some_and(|a| !a.alive()) {
            self.agent = None;
        }
        if self.agent.is_none() {
            let exe = self
                .brain
                .find()
                .ok_or(format!("{} が見つからない", self.brain.label()))?;
            let owner = memory::active();
            let url = memory::serve(owner)?;
            let mut agent = Agent::start(self.brain, &exe, owner, &url, &self.setup, false)?;
            agent.trace = Some(
                std::fs::OpenOptions::new()
                    .create(true)
                    .append(true)
                    .open(&self.trace)
                    .map_err(|e| e.to_string())?,
            );
            self.agent = Some(agent);
        }
        let agent = self.agent.as_mut().expect("直前に入れた");
        let sent = match (agent.fresh, memory::startup_context(agent.owner)) {
            (true, Some(context)) => format!("{context}{text}"),
            _ => text.to_string(),
        };
        agent.fresh = false;
        if let Some(mut file) = agent.trace.as_ref() {
            let ms = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0);
            let _ = writeln!(file, "{}", json!({ "ms": ms, "dir": "say", "line": text }));
        }
        match agent.turn(None, &sent) {
            Ok(reply) => {
                agent.transcript.push((text.to_string(), reply.text.clone()));
                Ok((reply.text, reply.stopped))
            }
            Err(e) => {
                self.agent = None;
                Err(e)
            }
        }
    }

    /// 実際に使う設定（モデルとエフォート）
    pub fn setup(&self) -> &Setup {
        &self.setup
    }

    /// 会話を終える（使う人がアプリを閉じたときと同じに、最近のやりとりを日記に残す）。次の `say` で起動し直す
    pub fn restart(&mut self) {
        self.agent = None;
    }
}
