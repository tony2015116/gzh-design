//! 导入备份前的「留底」：把当时的全部数据存成一个 JSON，放在应用数据目录的 导入前留底/ 里，
//! 只留最近 KEEP 份。导入后不满意，可以从留底恢复。

use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;

const DIR_NAME: &str = "导入前留底";
pub const KEEP: usize = 5;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotInfo {
    name: String,
    bytes: u64,
}

fn base_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join(DIR_NAME))
}

/// 文件名由前端按时间起：「2026-12-15 10-32-05.json」这样，只允许数字、横线、空格
fn check_name(name: &str) -> Result<(), String> {
    let stem = name.strip_suffix(".json").ok_or("留底文件名不对")?;
    if stem.is_empty() || stem.len() > 40 || !stem.chars().all(|c| c.is_ascii_digit() || c == '-' || c == ' ') {
        return Err("留底文件名不对".into());
    }
    Ok(())
}

fn list_in(dir: &Path) -> Vec<SnapshotInfo> {
    let mut out: Vec<SnapshotInfo> = fs::read_dir(dir)
        .map(|entries| {
            entries
                .filter_map(|entry| entry.ok())
                .filter_map(|entry| {
                    let name = entry.file_name().to_string_lossy().into_owned();
                    check_name(&name).ok()?;
                    let bytes = entry.metadata().ok()?.len();
                    Some(SnapshotInfo { name, bytes })
                })
                .collect()
        })
        .unwrap_or_default();
    // 名字就是时间，倒序就是最新的在前
    out.sort_by(|a, b| b.name.cmp(&a.name));
    out
}

fn save_in(dir: &Path, name: &str, json: &str) -> Result<(), String> {
    check_name(name)?;
    serde_json::from_str::<serde_json::Value>(json).map_err(|_| "留底不是合法的 JSON".to_string())?;
    fs::create_dir_all(dir).map_err(|e| format!("建不了留底文件夹：{e}"))?;
    let file = dir.join(name);
    let tmp = file.with_extension("tmp");
    fs::write(&tmp, json).map_err(|e| format!("留底写不进去：{e}"))?;
    fs::rename(&tmp, &file).map_err(|e| format!("留底写不进去：{e}"))?;
    for old in list_in(dir).into_iter().skip(KEEP) {
        let _ = fs::remove_file(dir.join(old.name));
    }
    Ok(())
}

fn read_in(dir: &Path, name: &str) -> Result<String, String> {
    check_name(name)?;
    fs::read_to_string(dir.join(name)).map_err(|e| format!("读不了这份留底：{e}"))
}

#[tauri::command]
pub fn snapshot_save(app: AppHandle, name: String, json: String) -> Result<(), String> {
    save_in(&base_dir(&app)?, &name, &json)
}

#[tauri::command]
pub fn snapshot_list(app: AppHandle) -> Result<Vec<SnapshotInfo>, String> {
    Ok(list_in(&base_dir(&app)?))
}

#[tauri::command]
pub fn snapshot_read(app: AppHandle, name: String) -> Result<String, String> {
    read_in(&base_dir(&app)?, &name)
}

#[tauri::command]
pub fn snapshot_open_dir(app: AppHandle) -> Result<(), String> {
    let dir = base_dir(&app)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    app.opener().open_path(dir.to_string_lossy(), None::<&str>).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("luobo-snap-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn names_are_timestamps_only() {
        assert!(check_name("2026-12-15 10-32-05.json").is_ok());
        assert!(check_name("../x.json").is_err());
        assert!(check_name("2026.json.exe").is_err());
        assert!(check_name("a.json").is_err());
        assert!(check_name(".json").is_err());
    }

    #[test]
    fn keeps_only_the_newest() {
        let dir = temp_dir("keep");
        for i in 0..7 {
            save_in(&dir, &format!("2026-12-1{i} 10-00-00.json"), "{}").unwrap();
        }
        let names: Vec<String> = list_in(&dir).into_iter().map(|s| s.name).collect();
        assert_eq!(names.len(), KEEP);
        assert_eq!(names[0], "2026-12-16 10-00-00.json");
        assert_eq!(names[KEEP - 1], "2026-12-12 10-00-00.json");
        assert_eq!(read_in(&dir, "2026-12-16 10-00-00.json").unwrap(), "{}");
        assert!(save_in(&dir, "2026-12-20 10-00-00.json", "not json").is_err());
        let _ = fs::remove_dir_all(&dir);
    }
}
