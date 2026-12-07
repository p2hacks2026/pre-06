//! 頭：体で起きたことを受け取り、NEMU. が次に何をするかを決める。
//! いまは、クリックされたら「！」と言うだけ。操作のデモ（`demo.rs`）が動いているあいだは、体で起きたことをデモに渡す。
//! AI とつなぐのは #14。
//! 返事のしかたを変えるときは、ブラウザ用のダミー `app/src/backend-mock.ts` も合わせる。

use tauri::AppHandle;

use crate::messages::{send_to_body, BodyCommand, BodyEvent, Emotion};
use crate::{demo, tray};

/// 体で起きたことを受け取る（フロントエンドから呼ぶコマンド）
#[tauri::command]
pub fn body_event(app: AppHandle, event: BodyEvent) {
    if tray::is_quitting() {
        match event {
            // 起動中に終了が選ばれた場合は、体の準備ができた時点でも指示を送る。
            BodyEvent::Ready => send_to_body(&app, BodyCommand::Quit),
            BodyEvent::QuitFinished => {
                crate::chat::shutdown();
                app.exit(0)
            }
            _ => {}
        }
        return;
    }
    // 影のつけ外しは、デモが動いていてもメニューのチェックに映す
    if let BodyEvent::Shadow { on } = event {
        tray::show_shadow(&app, on);
        return;
    }
    // デモが動いているときのクリックは「承認」なので、「！」とは言わない
    if demo::deliver(&event) {
        return;
    }
    match event {
        BodyEvent::Clicked => send_to_body(
            &app,
            BodyCommand::Say {
                id: None,
                text: "！".into(),
                emotion: Some(Emotion::Surprised),
            },
        ),
        // デモの外で押す動きを試したとき（開発者ツールから pressAt を送ったとき）は、本当には押さずにすぐ戻す
        BodyEvent::Touched { id } => send_to_body(&app, BodyCommand::Release { id }),
        BodyEvent::Ready
        | BodyEvent::Done { .. }
        | BodyEvent::Shadow { .. }
        | BodyEvent::QuitFinished => {}
    }
}
