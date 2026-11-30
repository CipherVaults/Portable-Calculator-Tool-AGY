//! Fixed destinations displayed in About. The webview supplies only the link ID.
use std::process::Command;

#[tauri::command]
pub fn open_project_link(destination: &str) -> Result<(), String> {
    let url = match destination {
        "aboutWebApp" => "https://ciphervaults.github.io/Portable-Calculator-Tool-AGY/",
        "aboutRepository" => "https://github.com/CipherVaults/Portable-Calculator-Tool-AGY",
        _ => return Err("Unknown project link".into()),
    };
    let launcher = if cfg!(target_os = "windows") {
        "explorer.exe"
    } else if cfg!(target_os = "macos") {
        "open"
    } else {
        "xdg-open"
    };
    let mut child = Command::new(launcher)
        .arg(url)
        .spawn()
        .map_err(|e| e.to_string())?;
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}
