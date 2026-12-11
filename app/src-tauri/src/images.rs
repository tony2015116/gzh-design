//! 图片文件夹 images/：从链接导入的文章，图片存在这里，正文里写 images/xxx.jpg。
//!
//! 打开了工作区时就是工作区里的 images/（和文章放在一起，同火星编辑器）；
//! 没有工作区时（老版本留下的）退回应用数据目录或设置里选的位置，记在 images-dir.json。
//!
//! 页面只能按文件名读写这一个文件夹：文件名不能带路径分隔符、不能是 . 开头、只能是图片扩展名。

use percent_encoding::percent_decode_str;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

const MAX_BYTES: usize = 40 * 1024 * 1024;
const EXTENSIONS: [&str; 7] = ["jpg", "jpeg", "png", "gif", "webp", "avif", "bmp"];

#[derive(Serialize)]
pub struct ImagesInfo {
    dir: String,
    custom: bool,
    /// 在工作区里（位置跟着工作区走，不能单独改）
    workspace: bool,
}

#[derive(Serialize, Deserialize)]
struct SavedDir {
    dir: String,
}

fn data_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path().app_data_dir().map_err(|e| e.to_string())
}

fn config_file(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(data_dir(app)?.join("images-dir.json"))
}

fn custom_dir(app: &tauri::AppHandle) -> Option<PathBuf> {
    let raw = std::fs::read_to_string(config_file(app).ok()?).ok()?;
    let saved: SavedDir = serde_json::from_str(&raw).ok()?;
    (!saved.dir.is_empty()).then(|| PathBuf::from(saved.dir))
}

fn images_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    if let Some(workspace) = crate::workspace::current_dir(app) {
        return Ok(workspace.join(crate::workspace::IMAGES_DIR));
    }
    legacy_dir(app)
}

/// 没有工作区时用的位置：设置里选的，或应用数据目录下的 images/
fn legacy_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    match custom_dir(app) {
        Some(dir) => Ok(dir),
        None => Ok(data_dir(app)?.join("images")),
    }
}

fn info(app: &tauri::AppHandle) -> Result<ImagesInfo, String> {
    Ok(ImagesInfo {
        dir: images_dir(app)?.to_string_lossy().into_owned(),
        custom: custom_dir(app).is_some(),
        workspace: crate::workspace::current_dir(app).is_some(),
    })
}

/// 合法的图片文件名
pub fn check_name(name: &str) -> Result<&str, String> {
    let bad = name.is_empty()
        || name.chars().count() > 120
        || name.starts_with('.')
        || name.chars().any(|c| matches!(c, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|') || (c as u32) < 0x20);
    let ext = Path::new(name)
        .extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.to_ascii_lowercase())
        .unwrap_or_default();
    if bad || !EXTENSIONS.contains(&ext.as_str()) {
        return Err(format!("图片文件名不合法：{}", name.chars().take(60).collect::<String>()));
    }
    Ok(name)
}

/// 同名文件已存在时加 -2、-3…
pub fn unique_name(name: &str, exists: impl Fn(&str) -> bool) -> Result<String, String> {
    if !exists(name) {
        return Ok(name.to_string());
    }
    let dot = name.rfind('.').unwrap_or(name.len());
    let (stem, ext) = name.split_at(dot);
    for n in 2..10000 {
        let candidate = format!("{stem}-{n}{ext}");
        if !exists(&candidate) {
            return Ok(candidate);
        }
    }
    Err("images 文件夹里同名的图片太多了。".into())
}

#[tauri::command]
pub fn images_info(app: tauri::AppHandle) -> Result<ImagesInfo, String> {
    info(&app)
}

#[tauri::command]
pub fn images_list(app: tauri::AppHandle) -> Result<Vec<String>, String> {
    let Ok(entries) = std::fs::read_dir(images_dir(&app)?) else {
        return Ok(Vec::new());
    };
    Ok(entries
        .filter_map(|entry| entry.ok())
        .filter(|entry| entry.file_type().map(|t| t.is_file()).unwrap_or(false))
        .filter_map(|entry| entry.file_name().into_string().ok())
        .filter(|name| check_name(name).is_ok())
        .collect())
}

/// 写一张图：内容走原始字节，文件名放在 x-file-name 请求头里。返回实际用的文件名（重名时改过）。
#[tauri::command]
pub fn images_write(app: tauri::AppHandle, request: Request<'_>) -> Result<String, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("图片数据格式不对。".into());
    };
    if bytes.is_empty() {
        return Err("图片数据是空的。".into());
    }
    if bytes.len() > MAX_BYTES {
        return Err("图片太大了。".into());
    }
    let name = request
        .headers()
        .get("x-file-name")
        .and_then(|value| value.to_str().ok())
        .map(|value| percent_decode_str(value).decode_utf8_lossy().into_owned())
        .unwrap_or_default();
    let name = check_name(&name)?.to_string();
    let dir = images_dir(&app)?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("建不了 images 文件夹：{e}"))?;
    let final_name = unique_name(&name, |candidate| dir.join(candidate).exists())?;
    std::fs::write(dir.join(&final_name), bytes).map_err(|e| format!("图片写入失败：{e}"))?;
    Ok(final_name)
}

#[tauri::command]
pub fn images_read(app: tauri::AppHandle, name: String) -> Result<Response, String> {
    let name = check_name(&name)?;
    let bytes = std::fs::read(images_dir(&app)?.join(name)).map_err(|_| format!("images 文件夹里找不到 {name}"))?;
    Ok(Response::new(bytes))
}

#[tauri::command]
pub async fn images_choose_dir(app: tauri::AppHandle) -> Result<Option<ImagesInfo>, String> {
    if crate::workspace::current_dir(&app).is_some() {
        return Err("图片放在工作区的 images 文件夹里，跟着工作区走；要换位置就换个工作区。".into());
    }
    let current = images_dir(&app)?;
    let Some(picked) = app.dialog().file().set_title("选择存放图片的文件夹").set_directory(&current).blocking_pick_folder() else {
        return Ok(None);
    };
    let dir = picked.into_path().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(data_dir(&app)?).map_err(|e| e.to_string())?;
    let saved = SavedDir { dir: dir.to_string_lossy().into_owned() };
    std::fs::write(config_file(&app)?, serde_json::to_string(&saved).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    info(&app).map(Some)
}

/// 搬家：老版本存的图片复制进工作区的 images/（同名的不覆盖），返回复制了几张。原图留着不删
#[tauri::command]
pub fn ws_migrate_images(app: tauri::AppHandle, dir: String) -> Result<usize, String> {
    let from = legacy_dir(&app)?;
    let to = Path::new(&dir).join(crate::workspace::IMAGES_DIR);
    let Ok(entries) = std::fs::read_dir(&from) else { return Ok(0) };
    if from == to {
        return Ok(0);
    }
    let mut copied = 0;
    for entry in entries.flatten() {
        let Ok(name) = entry.file_name().into_string() else { continue };
        if check_name(&name).is_err() || !entry.file_type().map(|t| t.is_file()).unwrap_or(false) {
            continue;
        }
        let target = to.join(&name);
        if target.exists() {
            continue;
        }
        std::fs::create_dir_all(&to).map_err(|e| e.to_string())?;
        std::fs::copy(entry.path(), &target).map_err(|e| format!("复制 {name} 失败：{e}"))?;
        copied += 1;
    }
    Ok(copied)
}

#[tauri::command]
pub fn images_reset_dir(app: tauri::AppHandle) -> Result<ImagesInfo, String> {
    let _ = std::fs::remove_file(config_file(&app)?);
    info(&app)
}

#[tauri::command]
pub fn images_open_dir(app: tauri::AppHandle) -> Result<(), String> {
    let dir = images_dir(&app)?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    app.opener().open_path(dir.to_string_lossy(), None::<&str>).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_stay_inside_the_folder() {
        assert!(check_name("捷报频传-1.jpg").is_ok());
        assert!(check_name("a.PNG").is_ok());
        assert!(check_name("../a.jpg").is_err());
        assert!(check_name("a/b.jpg").is_err());
        assert!(check_name("a\\b.jpg").is_err());
        assert!(check_name(".hidden.jpg").is_err());
        assert!(check_name("a.exe").is_err());
        assert!(check_name("").is_err());
    }

    #[test]
    fn duplicate_names_get_a_number() {
        let taken = ["a-1.jpg", "a-1-2.jpg"];
        assert_eq!(unique_name("b.jpg", |n| taken.contains(&n)).unwrap(), "b.jpg");
        assert_eq!(unique_name("a-1.jpg", |n| taken.contains(&n)).unwrap(), "a-1-3.jpg");
    }
}
