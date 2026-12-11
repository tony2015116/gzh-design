//! 工作区：文章就是硬盘上一个普通文件夹里的 .md 文件（做法参考火星编辑器 Mars Editor 的 vault.rs，MIT 协议）。
//!
//! ```text
//! <工作区>/
//!   随便起名.md          任意层级的 .md / .markdown / .txt 都是一篇文章
//!   系列/第一篇.md       文件夹就是真实的文件夹
//!   images/xxx.jpg       从链接导入、粘贴的图片默认放这里；正文里写 images/xxx.jpg
//! ```
//!
//! 文件夹里只放作者自己的东西。每篇的推送信息（作者、摘要、封面、草稿 id）、
//! 「哪个文件是哪篇文章」的对照、历史版本，都放在应用数据目录 workspaces/<工作区指纹>/ 下，
//! 不往作者的文件夹里塞配置文件。
//!
//! 外部工具（Claude Code、记事本、git）改了文件，监听器会通知页面刷新；
//! 写回时比对修改时间，两边都改过就报冲突，不互相覆盖。删除走系统回收站。
//!
//! 页面送来的相对路径一律当作不可信输入：拼接后必须仍在工作区里（resolve）。

use notify::{RecursiveMode, Watcher};
use serde::Serialize;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

/// 记住上次打开的工作区（在应用数据目录里，不在工作区里）
const POINTER_FILE: &str = "workspace.txt";
pub const IMAGES_DIR: &str = "images";
const TEXT_EXTS: [&str; 3] = ["md", "markdown", "txt"];
/// 太深、太多的目录多半不是写作文件夹（选错了文件夹），走到这里就停
const MAX_DEPTH: usize = 8;
const MAX_FILES: usize = 5000;
const MAX_TEXT_BYTES: u64 = 5 * 1024 * 1024;

#[derive(Default)]
pub struct WatchState(Mutex<Option<notify::RecommendedWatcher>>);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileDto {
    /// 相对工作区的路径，/ 分隔，含扩展名
    path: String,
    content: String,
    updated_at: f64,
}

#[derive(Serialize)]
pub struct WorkspaceData {
    files: Vec<FileDto>,
    /// 所有文件夹的相对路径（不含 images 和隐藏文件夹）
    dirs: Vec<String>,
}

#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum WriteResult {
    #[serde(rename_all = "camelCase")]
    Ok { updated_at: f64 },
    /// 硬盘上的文件在上次读取之后被别的程序改过
    #[serde(rename_all = "camelCase")]
    Conflict { disk_content: String, disk_updated_at: f64 },
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Created {
    path: String,
    updated_at: f64,
}

/* ---------------- 路径 ---------------- */

/// 相对路径 → 工作区里的绝对路径；不许绝对路径、..、盘符
pub fn resolve(dir: &str, rel: &str) -> Result<PathBuf, String> {
    let root = PathBuf::from(dir);
    if rel.is_empty() {
        return Ok(root);
    }
    let rel_path = Path::new(rel);
    if !rel_path.components().all(|c| matches!(c, Component::Normal(_))) {
        return Err(format!("路径不合法：{rel}"));
    }
    Ok(root.join(rel_path))
}

fn rel_of(root: &Path, path: &Path) -> Option<String> {
    let rel = path.strip_prefix(root).ok()?;
    let parts: Vec<String> = rel.components().filter_map(|c| match c {
        Component::Normal(s) => s.to_str().map(String::from),
        _ => None,
    }).collect();
    (!parts.is_empty()).then(|| parts.join("/"))
}

/// 文件名 / 文件夹名：不能带路径分隔符和 Windows 不允许的字符
pub fn check_name(name: &str) -> Result<String, String> {
    let trimmed = name.trim().trim_end_matches(['.', ' ']).to_string();
    let bad = trimmed.is_empty()
        || trimmed.starts_with('.')
        || trimmed.chars().count() > 120
        || trimmed.chars().any(|c| matches!(c, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|') || (c as u32) < 0x20);
    const RESERVED: [&str; 22] = ["CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9"];
    let stem = trimmed.split('.').next().unwrap_or("").to_ascii_uppercase();
    if bad || RESERVED.contains(&stem.as_str()) {
        return Err(format!("名字不能用：{}", name.chars().take(40).collect::<String>()));
    }
    Ok(trimmed)
}

/// 重名时加 -2、-3…（扩展名保留）
pub fn unique_path(dir: &Path, name: &str) -> PathBuf {
    let first = dir.join(name);
    if !first.exists() {
        return first;
    }
    let (stem, ext) = match name.rfind('.') {
        Some(i) if i > 0 => (&name[..i], &name[i..]),
        _ => (name, ""),
    };
    for n in 2..10000 {
        let candidate = dir.join(format!("{stem} {n}{ext}"));
        if !candidate.exists() {
            return candidate;
        }
    }
    first
}

fn mtime_ms(path: &Path) -> Result<f64, String> {
    let meta = fs::metadata(path).map_err(|e| e.to_string())?;
    let modified = meta.modified().map_err(|e| e.to_string())?;
    Ok(modified.duration_since(UNIX_EPOCH).map(|d| d.as_secs_f64() * 1000.0).unwrap_or(0.0).floor())
}

fn is_text_file(path: &Path) -> bool {
    path.extension().and_then(|e| e.to_str()).map(|e| TEXT_EXTS.contains(&e.to_ascii_lowercase().as_str())).unwrap_or(false)
}

fn is_hidden(name: &str) -> bool {
    name.starts_with('.') || name == "node_modules" || name == "$RECYCLE.BIN" || name == "System Volume Information"
}

fn read_text(path: &Path) -> Result<String, String> {
    let bytes = fs::read(path).map_err(|e| e.to_string())?;
    let text = String::from_utf8_lossy(&bytes).into_owned();
    Ok(text.strip_prefix('\u{feff}').map(String::from).unwrap_or(text))
}

/// 写文件：先写临时文件再改名，写到一半断电也不会留下半篇
fn write_text(path: &Path, content: &str) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension("luobo-tmp");
    fs::write(&tmp, content).map_err(|e| e.to_string())?;
    fs::rename(&tmp, path).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        e.to_string()
    })
}

/* ---------------- 读整个工作区 ---------------- */

pub fn load(dir: &str) -> Result<WorkspaceData, String> {
    let root = PathBuf::from(dir);
    fs::create_dir_all(&root).map_err(|e| format!("建不了工作区文件夹：{e}"))?;
    let mut files = Vec::new();
    let mut dirs = Vec::new();
    walk(&root, &root, 0, &mut files, &mut dirs);
    files.sort_by(|a, b| b.updated_at.total_cmp(&a.updated_at));
    dirs.sort();
    Ok(WorkspaceData { files, dirs })
}

fn walk(root: &Path, current: &Path, depth: usize, files: &mut Vec<FileDto>, dirs: &mut Vec<String>) {
    if depth > MAX_DEPTH || files.len() >= MAX_FILES {
        return;
    }
    let Ok(entries) = fs::read_dir(current) else { return };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if is_hidden(&name) {
            continue;
        }
        let path = entry.path();
        let Ok(kind) = entry.file_type() else { continue };
        if kind.is_dir() {
            // 根目录的 images/ 是图片仓库，不是文章文件夹
            if depth == 0 && name == IMAGES_DIR {
                continue;
            }
            if let Some(rel) = rel_of(root, &path) {
                dirs.push(rel);
            }
            walk(root, &path, depth + 1, files, dirs);
        } else if kind.is_file() && is_text_file(&path) {
            if entry.metadata().map(|m| m.len() > MAX_TEXT_BYTES).unwrap_or(true) {
                continue;
            }
            let (Some(rel), Ok(content), Ok(updated_at)) = (rel_of(root, &path), read_text(&path), mtime_ms(&path)) else { continue };
            files.push(FileDto { path: rel, content, updated_at });
            if files.len() >= MAX_FILES {
                return;
            }
        }
    }
}

/* ---------------- 命令 ---------------- */

fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_data_dir().map_err(|e| e.to_string())
}

/// 上次打开的工作区（文件夹还在才算）
pub fn current_dir(app: &AppHandle) -> Option<PathBuf> {
    let raw = fs::read_to_string(data_dir(app).ok()?.join(POINTER_FILE)).ok()?;
    let dir = PathBuf::from(raw.trim());
    dir.is_dir().then_some(dir)
}

#[tauri::command]
pub fn ws_recall(app: AppHandle) -> Option<String> {
    current_dir(&app).map(|dir| dir.to_string_lossy().into_owned())
}

#[tauri::command]
pub async fn ws_pick(app: AppHandle) -> Result<Option<String>, String> {
    let mut dialog = app.dialog().file().set_title("选择存放文章的文件夹（工作区）");
    if let Some(current) = current_dir(&app) {
        dialog = dialog.set_directory(current);
    }
    let Some(picked) = dialog.blocking_pick_folder() else { return Ok(None) };
    Ok(Some(picked.into_path().map_err(|e| e.to_string())?.to_string_lossy().into_owned()))
}

/// 打开工作区并记住它
#[tauri::command]
pub fn ws_open(app: AppHandle, dir: String) -> Result<WorkspaceData, String> {
    let data = load(&dir)?;
    let base = data_dir(&app)?;
    fs::create_dir_all(&base).map_err(|e| e.to_string())?;
    fs::write(base.join(POINTER_FILE), &dir).map_err(|e| e.to_string())?;
    Ok(data)
}

/// 重新读一遍（外部改动后刷新）
#[tauri::command]
pub fn ws_load(dir: String) -> Result<WorkspaceData, String> {
    if !Path::new(&dir).is_dir() {
        return Err("工作区文件夹不见了：可能被移动或删除了。".into());
    }
    load(&dir)
}

#[tauri::command]
pub fn ws_read(dir: String, path: String) -> Result<FileDto, String> {
    let file = resolve(&dir, &path)?;
    Ok(FileDto { content: read_text(&file).map_err(|e| format!("读不了 {path}：{e}"))?, updated_at: mtime_ms(&file)?, path })
}

/// 写回一篇。base_updated_at 是上次读到的修改时间：硬盘上的更新过，就不写，交给页面处理冲突
#[tauri::command]
pub fn ws_write(dir: String, path: String, content: String, base_updated_at: Option<f64>) -> Result<WriteResult, String> {
    let file = resolve(&dir, &path)?;
    if !is_text_file(&file) {
        return Err("只能写 .md / .markdown / .txt 文件".into());
    }
    if let (Some(base), true) = (base_updated_at, file.exists()) {
        let disk = mtime_ms(&file)?;
        // 文件系统的时间精度各不相同，差 1 毫秒以内算同一个
        if (disk - base).abs() > 1.0 {
            return Ok(WriteResult::Conflict { disk_content: read_text(&file)?, disk_updated_at: disk });
        }
    }
    write_text(&file, &content).map_err(|e| format!("写不了 {path}：{e}"))?;
    Ok(WriteResult::Ok { updated_at: mtime_ms(&file)? })
}

/// 在 parent 文件夹里新建一篇；重名时加序号，不覆盖已有文件
#[tauri::command]
pub fn ws_create(dir: String, parent: String, name: String, content: String) -> Result<Created, String> {
    let folder = resolve(&dir, &parent)?;
    let name = check_name(&name)?;
    let file_name = if is_text_file(Path::new(&name)) { name } else { format!("{name}.md") };
    fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let target = unique_path(&folder, &file_name);
    write_text(&target, &content)?;
    let root = PathBuf::from(&dir);
    Ok(Created { path: rel_of(&root, &target).ok_or("路径不合法")?, updated_at: mtime_ms(&target)? })
}

#[tauri::command]
pub fn ws_mkdir(dir: String, parent: String, name: String) -> Result<String, String> {
    let folder = resolve(&dir, &parent)?;
    let target = unique_path(&folder, &check_name(&name)?);
    fs::create_dir_all(&target).map_err(|e| format!("建不了文件夹：{e}"))?;
    rel_of(Path::new(&dir), &target).ok_or_else(|| "路径不合法".into())
}

/// 改名（同一个文件夹里）。目标已存在时报错，不覆盖
#[tauri::command]
pub fn ws_rename(dir: String, path: String, name: String) -> Result<String, String> {
    let source = resolve(&dir, &path)?;
    if path.is_empty() || !source.exists() {
        return Err(format!("找不到 {path}"));
    }
    let name = check_name(&name)?;
    let name = if source.is_file() && !is_text_file(Path::new(&name)) {
        let ext = source.extension().and_then(|e| e.to_str()).unwrap_or("md");
        format!("{name}.{ext}")
    } else {
        name
    };
    let target = source.parent().ok_or("路径不合法")?.join(&name);
    if target == source {
        return Ok(path);
    }
    // Windows 上只改大小写时，目标「已存在」的就是它自己
    let same_file = target.to_string_lossy().to_lowercase() == source.to_string_lossy().to_lowercase();
    if target.exists() && !same_file {
        return Err(format!("这个文件夹里已经有「{name}」了"));
    }
    fs::rename(&source, &target).map_err(|e| format!("改不了名：{e}"))?;
    rel_of(Path::new(&dir), &target).ok_or_else(|| "路径不合法".into())
}

/// 挪到另一个文件夹（空字符串是工作区根目录）。不能挪进自己里面；目标里重名时报错
#[tauri::command]
pub fn ws_move(dir: String, path: String, to_parent: String) -> Result<String, String> {
    let source = resolve(&dir, &path)?;
    let folder = resolve(&dir, &to_parent)?;
    if path.is_empty() || !source.exists() {
        return Err(format!("找不到 {path}"));
    }
    if to_parent == path || to_parent.starts_with(&format!("{path}/")) {
        return Err("不能把文件夹挪进它自己里面".into());
    }
    let name = source.file_name().ok_or("路径不合法")?;
    let target = folder.join(name);
    if target == source {
        return Ok(path);
    }
    if target.exists() {
        return Err(format!("目标文件夹里已经有「{}」了", name.to_string_lossy()));
    }
    fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    fs::rename(&source, &target).map_err(|e| format!("挪不了：{e}"))?;
    rel_of(Path::new(&dir), &target).ok_or_else(|| "路径不合法".into())
}

/// 删除：进系统回收站；所在位置没有回收站（网络盘等）才真删。返回是否进了回收站
#[tauri::command]
pub fn ws_trash(dir: String, path: String) -> Result<bool, String> {
    if path.is_empty() {
        return Err("不能删除工作区本身".into());
    }
    let target = resolve(&dir, &path)?;
    if !target.exists() {
        return Ok(true);
    }
    match trash::delete(&target) {
        Ok(()) => Ok(true),
        Err(_) => {
            if target.is_dir() {
                fs::remove_dir_all(&target).map_err(|e| format!("删不掉 {path}：{e}"))?;
            } else {
                fs::remove_file(&target).map_err(|e| format!("删不掉 {path}：{e}"))?;
            }
            Ok(false)
        }
    }
}

/// 在资源管理器里显示
#[tauri::command]
pub fn ws_reveal(app: AppHandle, dir: String, path: String) -> Result<(), String> {
    let target = resolve(&dir, &path)?;
    if path.is_empty() || target.is_dir() {
        fs::create_dir_all(&target).map_err(|e| e.to_string())?;
        return app.opener().open_path(target.to_string_lossy(), None::<&str>).map_err(|e| e.to_string());
    }
    app.opener().reveal_item_in_dir(&target).map_err(|e| e.to_string())
}

/// 监听整个工作区，有变化就把相对路径发给页面（workspace:changed）
#[tauri::command]
pub fn ws_watch(app: AppHandle, state: State<WatchState>, dir: String) -> Result<(), String> {
    let root = PathBuf::from(&dir);
    if !root.is_dir() {
        return Err("工作区文件夹不存在".into());
    }
    let real_root = root.canonicalize().unwrap_or_else(|_| root.clone());
    let handle = app.clone();
    let mut watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        let Ok(event) = res else { return };
        let paths: Vec<String> = event
            .paths
            .iter()
            .filter_map(|p| rel_of(&real_root, p).or_else(|| rel_of(&root, p)))
            .filter(|p| !p.split('/').any(is_hidden) && !p.ends_with(".luobo-tmp"))
            .collect();
        if !paths.is_empty() {
            let _ = handle.emit("workspace:changed", paths);
        }
    })
    .map_err(|e| format!("建不了监听器：{e}"))?;
    watcher.watch(Path::new(&dir), RecursiveMode::Recursive).map_err(|e| format!("监听不了工作区：{e}"))?;
    *state.0.lock().map_err(|e| e.to_string())? = Some(watcher);
    Ok(())
}

/* ---------------- 工作区之外的数据：推送信息、历史版本 ---------------- */

/// 工作区路径的指纹（FNV-1a 64），用来给每个工作区分一个数据目录
pub fn fingerprint(dir: &str) -> String {
    let normalized = dir.trim_end_matches(['/', '\\']).replace('\\', "/").to_lowercase();
    let mut hash: u64 = 0xcbf29ce484222325;
    for byte in normalized.bytes() {
        hash ^= byte as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{hash:016x}")
}

/// key 只能是 state 或 versions/<id>
pub fn data_key(key: &str) -> Result<PathBuf, String> {
    let ok_id = |s: &str| !s.is_empty() && s.len() <= 64 && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    match key.split_once('/') {
        None if key == "state" => Ok(PathBuf::from("state.json")),
        Some(("versions", id)) if ok_id(id) => Ok(PathBuf::from("versions").join(format!("{id}.json"))),
        _ => Err(format!("数据键不合法：{key}")),
    }
}

fn data_file(app: &AppHandle, dir: &str, key: &str) -> Result<PathBuf, String> {
    Ok(data_dir(app)?.join("workspaces").join(fingerprint(dir)).join(data_key(key)?))
}

#[tauri::command]
pub fn ws_data_read(app: AppHandle, dir: String, key: String) -> Result<Option<String>, String> {
    let file = data_file(&app, &dir, &key)?;
    match fs::read_to_string(&file) {
        Ok(text) => Ok(Some(text)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub fn ws_data_write(app: AppHandle, dir: String, key: String, json: String) -> Result<(), String> {
    serde_json::from_str::<serde_json::Value>(&json).map_err(|_| "数据不是合法的 JSON".to_string())?;
    let file = data_file(&app, &dir, &key)?;
    if let Some(parent) = file.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let tmp = file.with_extension("tmp");
    fs::write(&tmp, json).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &file).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("luobo-ws-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn paths_stay_inside_the_workspace() {
        assert!(resolve("/w", "a/b.md").is_ok());
        assert!(resolve("/w", "../x.md").is_err());
        assert!(resolve("/w", "a/../../x.md").is_err());
        assert!(resolve("/w", "/etc/passwd").is_err());
        assert!(check_name("周报.md").is_ok());
        for bad in ["", ".git", "a/b", "a:b", "CON", "con.md", "   "] {
            assert!(check_name(bad).is_err(), "{bad}");
        }
        assert_eq!(check_name("标题. ").unwrap(), "标题");
    }

    #[test]
    fn data_keys_are_restricted() {
        assert!(data_key("state").is_ok());
        assert!(data_key("versions/a_1-b").is_ok());
        assert!(data_key("versions/../x").is_err());
        assert!(data_key("other").is_err());
        assert_eq!(fingerprint("C:\\Users\\a\\写作\\"), fingerprint("c:/users/a/写作"));
    }

    #[test]
    fn create_write_rename_move_and_load() {
        let root = temp_dir("flow");
        let dir = root.to_string_lossy().into_owned();
        let a = ws_create(dir.clone(), String::new(), "第一篇".into(), "# 第一篇\n".into()).unwrap();
        assert_eq!(a.path, "第一篇.md");
        let b = ws_create(dir.clone(), String::new(), "第一篇".into(), "x".into()).unwrap();
        assert_eq!(b.path, "第一篇 2.md", "重名不覆盖");
        let folder = ws_mkdir(dir.clone(), String::new(), "系列".into()).unwrap();
        fs::create_dir_all(root.join("images")).unwrap();
        fs::create_dir_all(root.join(".git")).unwrap();
        fs::write(root.join(".git/HEAD.md"), "x").unwrap();

        // 冲突：硬盘上的比上次读到的新
        match ws_write(dir.clone(), a.path.clone(), "改".into(), Some(a.updated_at - 5000.0)).unwrap() {
            WriteResult::Conflict { disk_content, .. } => assert_eq!(disk_content, "# 第一篇\n"),
            _ => panic!("应该报冲突"),
        }
        let WriteResult::Ok { updated_at } = ws_write(dir.clone(), a.path.clone(), "# 改过\n".into(), Some(a.updated_at)).unwrap() else { panic!() };
        assert!(updated_at > 0.0);

        let moved = ws_move(dir.clone(), a.path.clone(), folder.clone()).unwrap();
        assert_eq!(moved, "系列/第一篇.md");
        assert!(ws_move(dir.clone(), folder.clone(), "系列".into()).is_err(), "不能挪进自己");
        let renamed = ws_rename(dir.clone(), moved, "终稿".into()).unwrap();
        assert_eq!(renamed, "系列/终稿.md");
        assert!(ws_rename(dir.clone(), b.path.clone(), "第一篇 2".into()).is_ok());

        let data = load(&dir).unwrap();
        let paths: Vec<&str> = data.files.iter().map(|f| f.path.as_str()).collect();
        assert!(paths.contains(&"系列/终稿.md"));
        assert!(paths.contains(&"第一篇 2.md"));
        assert_eq!(data.files.len(), 2, "隐藏文件夹里的不算");
        assert_eq!(data.dirs, vec!["系列".to_string()], "images 和 .git 不算文章文件夹");
        assert_eq!(ws_read(dir.clone(), "系列/终稿.md".into()).unwrap().content, "# 改过\n");
        let _ = fs::remove_dir_all(&root);
    }
}
