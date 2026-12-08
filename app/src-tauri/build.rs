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
            "memory_list",
            "memory_forget",
            "routine_list",
            "routine_save",
            "routine_try",
            "ai_confirm_status",
            "ai_confirm",
            "ai_settings",
            "set_full_access",
            "set_blocked_apps",
            "set_background",
            "ai_takeover",
            "ai_manual_start",
            "ai_manual_call",
            "ai_manual_stop",
            "open_nemu_folder",
            "tasks_list",
            "task_again",
            "task_mine",
            "task_close",
            "task_stop",
        ]),
    ))
    .expect("tauri-build に失敗した");
}
