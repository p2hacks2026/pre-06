//! 頭：体で起きたことを受け取り、NEMU. が次に何をするかを決める。
//! いまは、クリックされたら「！」と言うだけ。AI とつなぐのは #14。
//! 返事のしかたを変えるときは、ブラウザ用のダミー `app/src/backend-mock.ts` も合わせる。

use tauri::AppHandle;

use crate::messages::{send_to_body, BodyCommand, BodyEvent, Emotion};

/// 体で起きたことを受け取る（フロントエンドから呼ぶコマンド）
#[tauri::command]
pub fn body_event(app: AppHandle, event: BodyEvent) {
    match event {
        BodyEvent::Clicked => send_to_body(
            &app,
            BodyCommand::Say {
                id: None,
                text: "！".into(),
                emotion: Some(Emotion::Surprised),
            },
        ),
        BodyEvent::Ready | BodyEvent::Done { .. } => {}
    }
}
