fn main() {
    // フロントエンドから呼べるコマンドを、ここに並べたものだけにする。
    // 並べたコマンドは、capabilities/default.json で allow-<コマンド名> として許可する
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "body_event",
            "stage_info",
            "open_settings",
            "play_motion",
            "set_shadow",
            "configure_cue",
            "cue_status",
            "glass_backdrop",
            "app_icon",
            "set_app_icon",
            "chat_brains",
            "chat_models",
            "chat_send",
            "chat_status",
            "chat_stop",
            "chat_forget",
        ]),
    ))
    .expect("tauri-build に失敗した");
}
