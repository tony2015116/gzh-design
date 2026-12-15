//! 萝卜排版的 Tauri 桌面端。
//!
//! 页面（React）和网页版是同一套代码；桌面端只补三件页面自己做不到的事：
//! - 公众号 AppSecret 存进系统凭据管理器（Windows 凭据管理器 / macOS 钥匙串），页面只能写不能读；
//!   换取 access_token 也在这里做，AppSecret 不经过页面。
//! - 「另存为」对话框 + 写文件（导出备份、导出图片、导出 Markdown）。
//! - 本机命令行 agent（claude / codex）：在每篇文章自己的工作目录里跑，见 agent.rs。
//! - 工作区：文章就是硬盘上一个文件夹里的 .md 文件，见 workspace.rs。
//! - 工作区里的 images/ 文件夹：从链接导入的图片存在这里，见 images.rs。
//! - 其余网络请求（PicGo、AI、公众号接口、下载图片）由 tauri-plugin-http 在 Rust 里发，不受跨域限制，
//!   页面那边在 src/desktop/tauriBridge.ts 里接管 fetch。

mod agent;
mod images;
mod workspace;
mod skills;
mod skill_files;
mod snapshots;

use percent_encoding::percent_decode_str;
use serde::{Deserialize, Serialize};
use tauri::ipc::{InvokeBody, Request};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;

const KEYRING_SERVICE: &str = "com.luobo.gzh.desktop";
const KEYRING_USER: &str = "wechat-credentials";

#[derive(Serialize, Deserialize, Default)]
struct StoredCredentials {
    #[serde(rename = "appId")]
    app_id: String,
    secret: String,
}

/// 给页面看的凭据信息：AppSecret 只露最后 4 位
#[derive(Serialize)]
struct PublicCredentials {
    configured: bool,
    #[serde(rename = "appId", skip_serializing_if = "Option::is_none")]
    app_id: Option<String>,
    #[serde(rename = "secretHint", skip_serializing_if = "Option::is_none")]
    secret_hint: Option<String>,
    encrypted: bool,
}

fn entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER).map_err(|e| format!("打不开系统凭据管理器：{e}"))
}

/// 只在调试版里：设了 LUOBO_TEST_CREDENTIALS_FILE 就把凭据存进这个文件，
/// 让没有系统钥匙串的测试环境（CI 容器）也能跑完整的公众号流程。正式版没有这段代码。
#[cfg(debug_assertions)]
fn test_store() -> Option<std::path::PathBuf> {
    std::env::var_os("LUOBO_TEST_CREDENTIALS_FILE").map(std::path::PathBuf::from)
}
#[cfg(not(debug_assertions))]
fn test_store() -> Option<std::path::PathBuf> {
    None
}

fn load_raw() -> Option<String> {
    match test_store() {
        Some(path) => std::fs::read_to_string(path).ok(),
        None => entry().ok()?.get_password().ok(),
    }
}

fn store_raw(raw: &str) -> Result<(), String> {
    match test_store() {
        Some(path) => std::fs::write(path, raw).map_err(|e| e.to_string()),
        None => entry()?.set_password(raw).map_err(|e| format!("AppSecret 没有存进系统凭据管理器：{e}")),
    }
}

fn delete_raw() -> Result<(), String> {
    if let Some(path) = test_store() {
        let _ = std::fs::remove_file(path);
        return Ok(());
    }
    match entry()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(format!("清除失败：{e}")),
    }
}

fn read_credentials() -> Option<StoredCredentials> {
    serde_json::from_str(&load_raw()?).ok()
}

fn public_credentials() -> PublicCredentials {
    match read_credentials() {
        Some(saved) if !saved.app_id.is_empty() => {
            let hint = if saved.secret.len() >= 4 { format!("••••{}", &saved.secret[saved.secret.len() - 4..]) } else { String::new() };
            PublicCredentials { configured: !saved.secret.is_empty(), app_id: Some(saved.app_id), secret_hint: Some(hint), encrypted: true }
        }
        _ => PublicCredentials { configured: false, app_id: None, secret_hint: None, encrypted: true },
    }
}

fn is_app_id(value: &str) -> bool {
    value.len() == 18 && value[..2].eq_ignore_ascii_case("wx") && value[2..].chars().all(|c| c.is_ascii_hexdigit())
}

fn is_secret(value: &str) -> bool {
    value.len() == 32 && value.chars().all(|c| c.is_ascii_hexdigit())
}

#[tauri::command]
fn credentials_get() -> PublicCredentials {
    public_credentials()
}

/// 保存 AppID 和 AppSecret；AppSecret 留空表示沿用已保存的
#[tauri::command]
fn credentials_save(app_id: String, secret: String) -> Result<PublicCredentials, String> {
    let app_id = app_id.trim().to_string();
    if !is_app_id(&app_id) {
        return Err("AppID 格式不对，应该是 wx 开头的 18 位字符。".into());
    }
    let secret = match secret.trim() {
        "" => read_credentials().map(|saved| saved.secret).unwrap_or_default(),
        value => value.to_string(),
    };
    if !is_secret(&secret) {
        return Err("AppSecret 格式不对，应该是 32 位字母和数字。".into());
    }
    let raw = serde_json::to_string(&StoredCredentials { app_id, secret }).map_err(|e| e.to_string())?;
    store_raw(&raw)?;
    Ok(public_credentials())
}

#[tauri::command]
fn credentials_clear() -> Result<PublicCredentials, String> {
    delete_raw()?;
    Ok(public_credentials())
}

/// 公众号接口地址（测试时可以用环境变量指到本地模拟服务）。页面里的上传、草稿请求也用同一个地址。
#[tauri::command]
fn wechat_api_base() -> String {
    std::env::var("GZH_WECHAT_API_BASE").unwrap_or_else(|_| "https://api.weixin.qq.com".into())
}

#[derive(Serialize)]
struct RawResponse {
    status: u16,
    body: String,
}

/// 用保存的 AppID / AppSecret 换 access_token，把公众号的原始响应交回页面，
/// 错误码的解释和 token 缓存都沿用页面里那套逻辑（desktop/wechat.cjs）。
#[tauri::command]
async fn wechat_stable_token(force_refresh: bool) -> Result<RawResponse, String> {
    let saved = read_credentials().filter(|saved| !saved.app_id.is_empty() && !saved.secret.is_empty());
    let saved = saved.ok_or("还没有填写公众号的 AppID 和 AppSecret。")?;
    let response = tauri_plugin_http::reqwest::Client::new()
        .post(format!("{}/cgi-bin/stable_token", wechat_api_base()))
        .header("Content-Type", "application/json")
        .body(
            serde_json::json!({
                "grant_type": "client_credential",
                "appid": saved.app_id,
                "secret": saved.secret,
                "force_refresh": force_refresh,
            })
            .to_string(),
        )
        .send()
        .await
        .map_err(|e| format!("连不上公众号接口：{e}"))?;
    let status = response.status().as_u16();
    let body = response.text().await.map_err(|e| format!("读取公众号响应失败：{e}"))?;
    Ok(RawResponse { status, body })
}

/// 弹出「另存为」并写入文件。文件内容走原始字节（不经过 JSON），文件名放在请求头里。
/// 返回保存到的路径；用户取消时返回 None。
#[tauri::command]
async fn save_file(app: tauri::AppHandle, request: Request<'_>) -> Result<Option<String>, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("文件内容格式不对。".into());
    };
    let header = |name: &str| {
        request
            .headers()
            .get(name)
            .and_then(|value| value.to_str().ok())
            .map(|value| percent_decode_str(value).decode_utf8_lossy().into_owned())
    };
    let file_name = header("x-file-name").unwrap_or_else(|| "导出文件".into());
    let mut dialog = app.dialog().file().set_file_name(&file_name);
    if let Some(ext) = std::path::Path::new(&file_name).extension().and_then(|ext| ext.to_str()) {
        let label = header("x-filter-name").unwrap_or_else(|| ext.to_uppercase());
        dialog = dialog.add_filter(label, &[ext]);
    }
    let Some(path) = dialog.blocking_save_file() else {
        return Ok(None);
    };
    let path = path.into_path().map_err(|e| e.to_string())?;
    std::fs::write(&path, bytes).map_err(|e| format!("写入失败：{e}"))?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

pub fn run() {
    tauri::Builder::default()
        // 再次打开时不开第二个窗口，把已有的窗口带到前台
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(agent::AgentState::default())
        .manage(workspace::WatchState::default())
        .invoke_handler(tauri::generate_handler![
            agent::agent_probe,
            agent::agent_models,
            agent::agent_run,
            agent::agent_read,
            agent::agent_stop,
            credentials_get,
            credentials_save,
            credentials_clear,
            wechat_stable_token,
            wechat_api_base,
            save_file,
            images::images_info,
            images::images_list,
            images::images_write,
            images::images_read,
            images::images_choose_dir,
            images::images_reset_dir,
            images::images_open_dir,
            workspace::ws_recall,
            workspace::ws_pick,
            workspace::ws_open,
            workspace::ws_load,
            workspace::ws_read,
            workspace::ws_write,
            workspace::ws_create,
            workspace::ws_mkdir,
            workspace::ws_rename,
            workspace::ws_move,
            workspace::ws_trash,
            workspace::ws_reveal,
            workspace::ws_watch,
            workspace::ws_data_read,
            workspace::ws_data_write,
            images::ws_migrate_images,
            skills::skills_default_dirs,
            skills::skills_pick_dir,
            skills::skills_scan,
            skill_files::skill_files_from_dir,
            skill_files::skill_files_put,
            skill_files::skill_files_remove,
            skill_files::skill_files_get,
            snapshots::snapshot_save,
            snapshots::snapshot_list,
            snapshots::snapshot_read,
            snapshots::snapshot_open_dir
        ])
        .run(tauri::generate_context!())
        .expect("启动失败");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_app_id_and_secret() {
        assert!(is_app_id("wx1234567890abcdef"));
        assert!(is_app_id("WX1234567890ABCDEF"));
        assert!(!is_app_id("wx1234"));
        assert!(!is_app_id("ab1234567890abcdef"));
        assert!(is_secret(&"a".repeat(32)));
        assert!(!is_secret(&"g".repeat(32)));
        assert!(!is_secret("abc"));
    }
}
