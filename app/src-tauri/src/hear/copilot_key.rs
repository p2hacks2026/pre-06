//! Copilot キーの Windows の設定（設定 → Bluetooth とデバイス → キーボード →「Copilot キーをカスタマイズする」と同じ場所）。
//! 置き換えをオンにしたら、変える前の値を `HKCU\Software\NEMU\CopilotKey` に残してから、Copilot キーで開くアプリを NEMU. にする。
//! オフにしたら残した値に戻す。アンインストールのときは、インストーラーの `windows/hooks.nsh` が同じ値から戻す。
//!
//! 値の場所は Microsoft のドキュメント（Copilot hardware key provider）にある
//! `HKCU\Software\Microsoft\Windows\Shell\BrandedKey` の `BrandedKeyChoiceType`（"Search"・"App" など）と `AppAumid`。
//! NEMU. はパッケージ（MSIX）のアプリではないので、Windows が Copilot キーで NEMU. を開くかは、実機で確かめていない。
//! 開かなくても、Copilot のアプリは開かなくなる。NEMU. が動いているあいだは、キーボードのフック（`hear.rs` の `copilot`）が先に受け取る

// Windows のほかでは、テストからだけ使う
#![cfg_attr(not(windows), allow(dead_code))]

/// Windows が Copilot キーの設定を読む場所
pub const SHELL_KEY: &str = r"Software\Microsoft\Windows\Shell\BrandedKey";
/// 変える前の値を残す場所（`windows/hooks.nsh` も読む）
pub const BACKUP_KEY: &str = r"Software\NEMU\CopilotKey";
/// 変える値
pub const VALUES: [&str; 2] = ["BrandedKeyChoiceType", "AppAumid"];

/// レジストリ（HKCU の文字列の値）の読み書き。テストではメモリの表を使う
pub trait Store {
    fn get(&self, key: &str, name: &str) -> Option<String>;
    fn set(&mut self, key: &str, name: &str, value: &str) -> Result<(), String>;
    fn delete(&mut self, key: &str, name: &str) -> Result<(), String>;
}

/// 置き換えているか（変える前の値を残してあるか）
pub fn active(store: &impl Store) -> bool {
    store.get(BACKUP_KEY, "Active").as_deref() == Some("1")
}

/// 値を書く。もう同じ値なら書きにいかない。
/// Windows の保護（UCPD）は、同じ値を書きなおすだけでも断るので、変えなくてよいときに失敗させない
fn put(store: &mut impl Store, key: &str, name: &str, value: &str) -> Result<(), String> {
    if store.get(key, name).as_deref() == Some(value) {
        return Ok(());
    }
    store.set(key, name, value)
}

/// Copilot キーで NEMU.（`aumid`）を開くようにする。変える前の値は、まだ残していなければ残す（何回呼んでも同じ）
pub fn apply(store: &mut impl Store, aumid: &str) -> Result<(), String> {
    if !active(store) {
        for name in VALUES {
            match store.get(SHELL_KEY, name) {
                Some(value) => {
                    store.set(BACKUP_KEY, &format!("Had{name}"), "1")?;
                    store.set(BACKUP_KEY, name, &value)?;
                }
                None => store.set(BACKUP_KEY, &format!("Had{name}"), "0")?,
            }
        }
        store.set(BACKUP_KEY, "Active", "1")?;
    }
    let result = put(store, SHELL_KEY, "BrandedKeyChoiceType", "App").and_then(|()| put(store, SHELL_KEY, "AppAumid", aumid));
    if result.is_err() {
        // 書けなかったら（Windows がこの設定を守っているなど）、書いた分を戻して、残した値も消す（半分だけ変わった状態にしない）
        let _ = restore(store);
    }
    result
}

/// 残した値に戻す。置き換えていなければ何もしない
pub fn restore(store: &mut impl Store) -> Result<(), String> {
    if !active(store) {
        return Ok(());
    }
    for name in VALUES {
        if store.get(BACKUP_KEY, &format!("Had{name}")).as_deref() == Some("1") {
            let value = store.get(BACKUP_KEY, name).unwrap_or_default();
            put(store, SHELL_KEY, name, &value)?;
        } else {
            store.delete(SHELL_KEY, name)?;
        }
        store.delete(BACKUP_KEY, name)?;
        store.delete(BACKUP_KEY, &format!("Had{name}"))?;
    }
    store.delete(BACKUP_KEY, "Active")
}

/// Windows のレジストリ（reg.exe で読み書きする）
#[cfg(windows)]
pub struct Registry;

#[cfg(windows)]
impl Registry {
    fn reg(args: &[&str]) -> std::io::Result<std::process::Output> {
        crate::chrome::hidden(std::process::Command::new("reg.exe")).args(args).output()
    }

    fn path(key: &str) -> String {
        format!(r"HKCU\{key}")
    }
}

#[cfg(windows)]
impl Store for Registry {
    fn get(&self, key: &str, name: &str) -> Option<String> {
        let output = Self::reg(&["query", &Self::path(key), "/v", name]).ok()?;
        if !output.status.success() {
            return None;
        }
        parse_query(&String::from_utf8_lossy(&output.stdout), name)
    }

    fn set(&mut self, key: &str, name: &str, value: &str) -> Result<(), String> {
        let output = Self::reg(&["add", &Self::path(key), "/v", name, "/t", "REG_SZ", "/d", value, "/f"]).map_err(|e| e.to_string())?;
        if output.status.success() {
            Ok(())
        } else {
            Err(write_error(name, &output.stderr))
        }
    }

    fn delete(&mut self, key: &str, name: &str) -> Result<(), String> {
        // ない値を消すのは失敗にしない
        let _ = Self::reg(&["delete", &Self::path(key), "/v", name, "/f"]);
        Ok(())
    }
}

/// 書けなかったときの、使う人に出す理由。
/// Copilot キーの値は、Windows の保護（UCPD。既定のアプリなどの設定を守るドライバー）が、設定の画面のほかからの書きかえを断る
/// （2026-12-12、nori2 の Windows 11 26H2 で確かめた。reg.exe は「Access is denied」を返す）。この保護は外さない・かいくぐらない。
/// reg.exe の理由は OEM の文字コード（日本語の Windows では Shift_JIS）で来るので、UTF-8 で読めて、断られた（denied）のでないときだけ添える
#[cfg_attr(not(windows), allow(dead_code))]
fn write_error(name: &str, stderr: &[u8]) -> String {
    let reason = std::str::from_utf8(stderr).map(str::trim).unwrap_or_default();
    if reason.is_empty() || reason.to_lowercase().contains("denied") {
        format!("Windows がこの設定（{name}）を保護しているため、書きかえられませんでした")
    } else {
        format!("Windows の設定（{name}）を書きかえられませんでした：{reason}")
    }
}

/// `reg query` の出力から、値を読む（例：`    AppAumid    REG_SZ    Microsoft.Copilot_8wekyb3d8bbwe!App`）
#[cfg_attr(not(windows), allow(dead_code))]
fn parse_query(text: &str, name: &str) -> Option<String> {
    text.lines().find_map(|line| {
        let rest = line.trim_start().strip_prefix(name)?;
        let rest = rest.trim_start();
        let (kind, value) = rest.split_once(char::is_whitespace).unwrap_or((rest, ""));
        kind.starts_with("REG_").then(|| value.trim().to_string())
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;

    #[derive(Default, Clone, PartialEq, Debug)]
    struct Memory(BTreeMap<(String, String), String>);

    impl Store for Memory {
        fn get(&self, key: &str, name: &str) -> Option<String> {
            self.0.get(&(key.into(), name.into())).cloned()
        }
        fn set(&mut self, key: &str, name: &str, value: &str) -> Result<(), String> {
            self.0.insert((key.into(), name.into()), value.into());
            Ok(())
        }
        fn delete(&mut self, key: &str, name: &str) -> Result<(), String> {
            self.0.remove(&(key.into(), name.into()));
            Ok(())
        }
    }

    const NEMU: &str = "dev.oyasumidopatec.nemu";

    #[test]
    fn turning_off_restores_the_previous_setting() {
        let mut store = Memory::default();
        store.set(SHELL_KEY, "BrandedKeyChoiceType", "App").unwrap();
        store.set(SHELL_KEY, "AppAumid", "Microsoft.Copilot_8wekyb3d8bbwe!App").unwrap();
        let before = store.clone();
        apply(&mut store, NEMU).unwrap();
        assert_eq!(store.get(SHELL_KEY, "AppAumid").as_deref(), Some(NEMU));
        // 起動のたびにもう一度呼んでも、残した値は NEMU. で上書きされない
        apply(&mut store, NEMU).unwrap();
        restore(&mut store).unwrap();
        assert_eq!(store, before);
    }

    #[test]
    fn values_that_did_not_exist_are_removed_again() {
        let mut store = Memory::default();
        apply(&mut store, NEMU).unwrap();
        assert_eq!(store.get(SHELL_KEY, "BrandedKeyChoiceType").as_deref(), Some("App"));
        restore(&mut store).unwrap();
        assert_eq!(store, Memory::default());
    }

    #[test]
    fn restoring_without_applying_changes_nothing() {
        let mut store = Memory::default();
        store.set(SHELL_KEY, "BrandedKeyChoiceType", "Search").unwrap();
        let before = store.clone();
        restore(&mut store).unwrap();
        assert_eq!(store, before);
    }

    /// 書きこめない値がある Windows（ほかの値は書ける）。同じ値を書きなおすだけでも断る（UCPD と同じ）
    struct Locked(Memory, &'static [&'static str]);

    impl Store for Locked {
        fn get(&self, key: &str, name: &str) -> Option<String> {
            self.0.get(key, name)
        }
        fn set(&mut self, key: &str, name: &str, value: &str) -> Result<(), String> {
            if key == SHELL_KEY && self.1.contains(&name) {
                return Err("アクセスが拒否されました".into());
            }
            self.0.set(key, name, value)
        }
        fn delete(&mut self, key: &str, name: &str) -> Result<(), String> {
            self.0.delete(key, name)
        }
    }

    #[test]
    fn a_failed_write_leaves_the_setting_as_it_was() {
        let mut memory = Memory::default();
        memory.set(SHELL_KEY, "BrandedKeyChoiceType", "Search").unwrap();
        let before = memory.clone();
        let mut store = Locked(memory, &["AppAumid"]);
        assert!(apply(&mut store, NEMU).is_err());
        assert_eq!(store.0, before);
    }

    /// nori2 の PC（2026-12-12）：Copilot キーで Microsoft 365 を開く設定で、どちらの値も Windows が守っている
    fn protected_pc() -> Memory {
        let mut memory = Memory::default();
        memory.set(SHELL_KEY, "BrandedKeyChoiceType", "App").unwrap();
        memory.set(SHELL_KEY, "AppAumid", "Microsoft.MicrosoftOfficeHub_8wekyb3d8bbwe!Microsoft.MicrosoftOfficeHub").unwrap();
        memory
    }

    #[test]
    fn a_protected_setting_is_left_alone_and_no_backup_stays() {
        let before = protected_pc();
        let mut store = Locked(before.clone(), &VALUES);
        assert!(apply(&mut store, NEMU).is_err());
        assert_eq!(store.0, before);
        // オフにする・もう一度オンにするを、何回くり返しても同じ
        restore(&mut store).unwrap();
        assert!(apply(&mut store, NEMU).is_err());
        assert_eq!(store.0, before);
    }

    #[test]
    fn a_backup_left_by_the_first_version_is_cleared() {
        // #652 の版は、書けなかったときに、変える前の値の控えだけを残した。値は変わっていないので、書かずに控えを消す
        let before = protected_pc();
        let mut memory = before.clone();
        for name in VALUES {
            let value = memory.get(SHELL_KEY, name).unwrap();
            memory.set(BACKUP_KEY, &format!("Had{name}"), "1").unwrap();
            memory.set(BACKUP_KEY, name, &value).unwrap();
        }
        memory.set(BACKUP_KEY, "Active", "1").unwrap();
        let mut store = Locked(memory, &VALUES);
        restore(&mut store).unwrap();
        assert_eq!(store.0, before);
    }

    #[test]
    fn says_when_windows_protects_the_setting() {
        assert!(write_error("BrandedKeyChoiceType", b"ERROR: Access is denied.\r\n").contains("保護している"));
        // 日本語の Windows の reg.exe は Shift_JIS で返す（UTF-8 として読めない）
        assert!(write_error("BrandedKeyChoiceType", &[0x83, 0x47, 0x83, 0x89, 0x81, 0x5b]).contains("保護している"));
        assert!(write_error("AppAumid", b"ERROR: The parameter is incorrect.").contains("The parameter is incorrect"));
    }

    #[test]
    fn reads_reg_query_output() {
        let text = "\r\nHKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\Shell\\BrandedKey\r\n    AppAumid    REG_SZ    Microsoft.Copilot_8wekyb3d8bbwe!App\r\n\r\n";
        assert_eq!(parse_query(text, "AppAumid").as_deref(), Some("Microsoft.Copilot_8wekyb3d8bbwe!App"));
        assert_eq!(parse_query(text, "BrandedKeyChoiceType"), None);
    }

    #[test]
    fn installer_restores_the_same_values() {
        // アンインストールで戻す処理（hooks.nsh）が、ここと同じ場所・名前を読んでいるか
        let hooks = include_str!("../../windows/hooks.nsh");
        assert!(hooks.contains(BACKUP_KEY));
        assert!(hooks.contains(SHELL_KEY));
        assert!(hooks.contains("\"Had${NAME}\""));
        for name in VALUES {
            assert!(hooks.contains(&format!("NEMU_RESTORE_COPILOT_VALUE \"{name}\"")), "hooks.nsh が {name} を戻していない");
        }
    }
}
