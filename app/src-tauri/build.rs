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
            "glass_backdrop",
            "app_icon",
            "set_app_icon",
            "chat_brains",
            "chat_models",
            "chat_send",
            "chat_status",
            "chat_stop",
            "chat_forget",
            "routine_list",
            "routine_save",
            "routine_try",
        ]),
    ))
    .expect("tauri-build に失敗した");
}
