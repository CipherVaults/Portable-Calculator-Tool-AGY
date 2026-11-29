//! Optional Windows Calculator Hardware Key (`AppKey\18`) binding helper.
//!
//! Uses safe `winreg` calls under `#![forbid(unsafe_code)]`, backs up any prior
//! `ShellExecute` / `Association` values before writing, and restores them cleanly
//! when disabled or uninstalled.
//!
//! All unit tests operate strictly on a unique temporary subkey under
//! `HKCU\Software\PortableCalculatorToolTest\...` and remove it on drop,
//! never touching the user's real `AppKey\18` registry key.
#![forbid(unsafe_code)]

use serde::Serialize;

#[cfg(windows)]
const APPKEY_18_SUBKEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Explorer\AppKey\18";
#[cfg(windows)]
const BACKUP_SUBKEY: &str = r"Software\PortableCalculatorTool\AppKey18Backup";

/// Serializable status of the Windows Calculator key (`AppKey 18`) binding.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppKeyStatus {
    pub supported: bool,
    pub enabled: bool,
    pub command: Option<String>,
    pub message: String,
}

#[cfg(windows)]
mod imp {
    use std::path::Path;

    use winreg::enums::{HKEY_CURRENT_USER, KEY_READ, KEY_WRITE};
    use winreg::RegKey;

    use super::{AppKeyStatus, APPKEY_18_SUBKEY, BACKUP_SUBKEY};

    fn format_launch_command(exe_path: &Path) -> String {
        format!("\"{}\" --mini", exe_path.display())
    }

    pub(crate) fn status_at(appkey_subkey: &str, exe_path: &Path) -> AppKeyStatus {
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let expected = format_launch_command(exe_path);
        let current = hkcu
            .open_subkey_with_flags(appkey_subkey, KEY_READ)
            .ok()
            .and_then(|k| k.get_value::<String, _>("ShellExecute").ok());
        let enabled = current
            .as_deref()
            .is_some_and(|val| val.eq_ignore_ascii_case(&expected));
        let message = if enabled {
            "Calculator hardware key opens Portable Calculator Mini.".to_string()
        } else {
            "Calculator hardware key uses the system default handler.".to_string()
        };
        AppKeyStatus {
            supported: true,
            enabled,
            command: current,
            message,
        }
    }

    pub(crate) fn enable_at(
        appkey_subkey: &str,
        backup_subkey: &str,
        exe_path: &Path,
    ) -> Result<AppKeyStatus, String> {
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let expected = format_launch_command(exe_path);

        // Snapshot existing values into backup_subkey if not already pointing to us
        if let Ok(existing) = hkcu.open_subkey_with_flags(appkey_subkey, KEY_READ) {
            let prev_shell = existing.get_value::<String, _>("ShellExecute").ok();
            let prev_assoc = existing.get_value::<String, _>("Association").ok();
            let already_ours = prev_shell
                .as_deref()
                .is_some_and(|val| val.eq_ignore_ascii_case(&expected));
            if !already_ours {
                let (bak, _) = hkcu
                    .create_subkey(backup_subkey)
                    .map_err(|e| format!("failed to create AppKey backup subkey: {e}"))?;
                bak.set_value("HasBackup", &1u32)
                    .map_err(|e| format!("failed to write backup marker: {e}"))?;
                match prev_shell {
                    Some(v) => {
                        bak.set_value("ShellExecute", &v)
                            .map_err(|e| format!("failed to back up ShellExecute: {e}"))?;
                    }
                    None => {
                        let _ = bak.delete_value("ShellExecute");
                    }
                }
                match prev_assoc {
                    Some(v) => {
                        bak.set_value("Association", &v)
                            .map_err(|e| format!("failed to back up Association: {e}"))?;
                    }
                    None => {
                        let _ = bak.delete_value("Association");
                    }
                }
            }
        }

        let (key, _) = hkcu
            .create_subkey(appkey_subkey)
            .map_err(|e| format!("failed to open AppKey 18 subkey: {e}"))?;
        let _ = key.delete_value("Association");
        key.set_value("ShellExecute", &expected)
            .map_err(|e| format!("failed to set ShellExecute on AppKey 18: {e}"))?;

        Ok(status_at(appkey_subkey, exe_path))
    }

    pub(crate) fn disable_at(
        appkey_subkey: &str,
        backup_subkey: &str,
        exe_path: &Path,
    ) -> Result<AppKeyStatus, String> {
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);

        let restored_from_backup =
            if let Ok(bak) = hkcu.open_subkey_with_flags(backup_subkey, KEY_READ) {
                let has_backup = bak.get_value::<u32, _>("HasBackup").unwrap_or(0) == 1;
                if has_backup {
                    let prev_shell = bak.get_value::<String, _>("ShellExecute").ok();
                    let prev_assoc = bak.get_value::<String, _>("Association").ok();
                    if prev_shell.is_some() || prev_assoc.is_some() {
                        let (key, _) = hkcu
                            .create_subkey(appkey_subkey)
                            .map_err(|e| format!("failed to open AppKey 18 for restore: {e}"))?;
                        match prev_shell {
                            Some(v) => {
                                key.set_value("ShellExecute", &v)
                                    .map_err(|e| format!("failed to restore ShellExecute: {e}"))?;
                            }
                            None => {
                                let _ = key.delete_value("ShellExecute");
                            }
                        }
                        match prev_assoc {
                            Some(v) => {
                                key.set_value("Association", &v)
                                    .map_err(|e| format!("failed to restore Association: {e}"))?;
                            }
                            None => {
                                let _ = key.delete_value("Association");
                            }
                        }
                    } else {
                        let _ = hkcu.delete_subkey_all(appkey_subkey);
                    }
                    true
                } else {
                    false
                }
            } else {
                false
            };

        if !restored_from_backup {
            if let Ok(key) = hkcu.open_subkey_with_flags(appkey_subkey, KEY_READ | KEY_WRITE) {
                let expected = format_launch_command(exe_path);
                if let Ok(cur) = key.get_value::<String, _>("ShellExecute") {
                    if cur.eq_ignore_ascii_case(&expected) {
                        let _ = key.delete_value("ShellExecute");
                    }
                }
            }
        }

        let _ = hkcu.delete_subkey_all(backup_subkey);
        Ok(status_at(appkey_subkey, exe_path))
    }

    pub fn current_status() -> AppKeyStatus {
        match std::env::current_exe() {
            Ok(exe) => status_at(APPKEY_18_SUBKEY, &exe),
            Err(e) => AppKeyStatus {
                supported: true,
                enabled: false,
                command: None,
                message: format!("Unable to resolve executable path: {e}"),
            },
        }
    }

    pub fn set_enabled(enabled: bool) -> Result<AppKeyStatus, String> {
        let exe = std::env::current_exe()
            .map_err(|e| format!("failed to resolve current executable: {e}"))?;
        if enabled {
            enable_at(APPKEY_18_SUBKEY, BACKUP_SUBKEY, &exe)
        } else {
            disable_at(APPKEY_18_SUBKEY, BACKUP_SUBKEY, &exe)
        }
    }
}

#[cfg(not(windows))]
mod imp {
    use super::AppKeyStatus;

    pub fn current_status() -> AppKeyStatus {
        AppKeyStatus {
            supported: false,
            enabled: false,
            command: None,
            message:
                "Windows Calculator Key (AppKey 18) binding is available on Windows desktop builds."
                    .to_string(),
        }
    }

    pub fn set_enabled(_enabled: bool) -> Result<AppKeyStatus, String> {
        Ok(current_status())
    }
}

pub use imp::{current_status, set_enabled};

#[cfg(all(test, windows))]
mod tests {
    use std::path::PathBuf;
    use std::time::{SystemTime, UNIX_EPOCH};

    use winreg::enums::{HKEY_CURRENT_USER, KEY_READ};
    use winreg::RegKey;

    use super::imp::{disable_at, enable_at, status_at};

    struct TempRegRoot(String);

    impl TempRegRoot {
        fn new(tag: &str) -> Self {
            let pid = std::process::id();
            let nanos = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0);
            Self(format!(
                r"Software\PortableCalculatorToolTest\{tag}_{pid}_{nanos}"
            ))
        }
    }

    impl Drop for TempRegRoot {
        fn drop(&mut self) {
            let hkcu = RegKey::predef(HKEY_CURRENT_USER);
            let _ = hkcu.delete_subkey_all(&self.0);
        }
    }

    #[test]
    fn appkey_temp_subkey_round_trip_and_restore() {
        let root = TempRegRoot::new("roundtrip");
        let appkey_sub = format!(r"{}\AppKey18", root.0);
        let backup_sub = format!(r"{}\Backup", root.0);
        let fake_exe =
            PathBuf::from(r"C:\Apps\PortableCalculatorTool\portable-calculator-tool.exe");

        // Seed a synthetic prior handler on the temp subkey (never touching real AppKey\18)
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let (seed, _) = hkcu.create_subkey(&appkey_sub).unwrap();
        seed.set_value("Association", &"calc.exe").unwrap();

        let s0 = status_at(&appkey_sub, &fake_exe);
        assert!(s0.supported);
        assert!(!s0.enabled);

        // Enable -> writes ShellExecute, removes Association, saves backup
        let s1 = enable_at(&appkey_sub, &backup_sub, &fake_exe).unwrap();
        assert!(s1.enabled);
        assert_eq!(
            s1.command.as_deref(),
            Some(r#""C:\Apps\PortableCalculatorTool\portable-calculator-tool.exe" --mini"#)
        );
        let reopened = hkcu.open_subkey_with_flags(&appkey_sub, KEY_READ).unwrap();
        assert!(reopened.get_value::<String, _>("Association").is_err());

        // Disable -> restores prior Association and cleans up backup
        let s2 = disable_at(&appkey_sub, &backup_sub, &fake_exe).unwrap();
        assert!(!s2.enabled);
        let after = hkcu.open_subkey_with_flags(&appkey_sub, KEY_READ).unwrap();
        assert_eq!(
            after.get_value::<String, _>("Association").unwrap(),
            "calc.exe"
        );
        assert!(after.get_value::<String, _>("ShellExecute").is_err());
        assert!(hkcu.open_subkey_with_flags(&backup_sub, KEY_READ).is_err());
    }
}
