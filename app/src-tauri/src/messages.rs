//! 体（フロントエンド）とバックエンドのあいだのメッセージ。
//! 形を変えるときは、フロントエンドの `app/src/messages.ts` と `app/src/backend-mock.ts` も一緒に変える。
//! 決めた理由は `docs/decisions/005-body-messages.md`。

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};

/// 気持ち。VRM の表情の名前と同じ
#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)] // 使っていない気持ちは、セリフを作る Phase で使う
pub enum Emotion {
    Neutral,
    Happy,
    Angry,
    Sad,
    Relaxed,
    Surprised,
}

/// バックエンド → 体：NEMU. にしてほしいこと。
/// `x`・`y` は、NEMU. のウィンドウの左上からの CSS ピクセル（`y` は下向き）。
/// `id` を付けると、終わったときに体が `BodyEvent::Done` を返す（途中で止められたときも返す）。
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
#[allow(dead_code)] // WalkTo は、動きの Phase（#26 から）で使う
pub enum BodyCommand {
    /// (x, y) の真下まで床の上を移動する
    WalkTo {
        #[serde(skip_serializing_if = "Option::is_none")]
        id: Option<u32>,
        x: f64,
        y: f64,
    },
    /// 吹き出しにセリフを出し、そのあいだ表情を変える
    Say {
        #[serde(skip_serializing_if = "Option::is_none")]
        id: Option<u32>,
        text: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        emotion: Option<Emotion>,
    },
}

/// 体 → バックエンド：体で起きたこと
#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
#[allow(dead_code)] // Done の中身は、指示が終わるのを待つ Phase（#14 など）で使う
pub enum BodyEvent {
    /// 体の準備ができて、指示を受け取れるようになった
    Ready,
    /// 使う人が NEMU. をクリックした
    Clicked,
    /// `id` の付いた指示が終わった。
    /// `interrupted` が true なら、次の指示が来て途中で止められた（`WalkTo` なら着いていない）
    Done { id: u32, interrupted: bool },
}

/// 体に指示を送る
pub fn send_to_body(app: &AppHandle, command: BodyCommand) {
    if let Err(e) = app.emit_to("main", "body-command", command) {
        eprintln!("体に指示を送れなかった: {e}");
    }
}
