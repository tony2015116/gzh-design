//! Skill 的完整文件夹（脚本、资料、模板、图片……）。
//!
//! 导入 Skill 时，整个文件夹存一份到应用数据目录的 skill-files/<id>/；Agent 每轮开始前，
//! 再把它复制进工作目录的 .claude/skills/<名字>/，这样 Skill 里的脚本也能用。
//! 从本机文件夹导入、但还没存过完整文件夹的旧 Skill，直接从原文件夹复制。

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

/// 一个 Skill 最多带多少文件、多大（防止误选了整个项目文件夹）
const MAX_FILES: usize = 2000;
const MAX_BYTES: u64 = 64 * 1024 * 1024;
const MAX_DEPTH: usize = 8;

fn skip_name(name: &str) -> bool {
    name.starts_with('.') || matches!(name, "node_modules" | "__pycache__" | "venv" | "target" | "dist-newstyle")
}

/// 存放位置：<应用数据>/skill-files/<id 换成安全的文件夹名>
fn store_dir(app: &AppHandle, id: &str) -> Result<PathBuf, String> {
    let base = app.path().app_data_dir().map_err(|e| e.to_string())?.join("skill-files");
    Ok(base.join(safe_id(id)?))
}

fn safe_id(id: &str) -> Result<String, String> {
    let name: String = id.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.' { c } else { '_' }).collect();
    let name = name.trim_matches('.').to_string();
    if name.is_empty() || name.len() > 120 {
        return Err(format!("Skill 编号不合法：{id}"));
    }
    Ok(name)
}

/// 相对路径只能往下走：不能是绝对路径，不能有 ..
fn safe_rel(rel: &str) -> Option<PathBuf> {
    let rel = rel.replace('\\', "/");
    let mut out = PathBuf::new();
    for part in rel.split('/') {
        if part.is_empty() || part == "." {
            continue;
        }
        if part == ".." || part.contains(':') {
            return None;
        }
        out.push(part);
    }
    if out.as_os_str().is_empty() { None } else { Some(out) }
}

struct Budget {
    files: usize,
    bytes: u64,
}

/// 复制文件夹（跟着链接走）。overwrite=false 时已有的文件不覆盖（工作目录里萝卜写好的 SKILL.md 优先）
fn copy_tree(src: &Path, dst: &Path, depth: usize, overwrite: bool, budget: &mut Budget) -> Result<(), String> {
    if depth > MAX_DEPTH {
        return Ok(());
    }
    fs::create_dir_all(dst).map_err(|e| format!("建不了目录：{e}"))?;
    let entries = fs::read_dir(src).map_err(|e| format!("读不了 {}：{e}", src.display()))?;
    let mut entries: Vec<_> = entries.flatten().collect();
    entries.sort_by_key(|e| e.file_name());
    for entry in entries {
        let name = entry.file_name();
        if skip_name(&name.to_string_lossy()) {
            continue;
        }
        let from = entry.path();
        let to = dst.join(&name);
        let Ok(meta) = fs::metadata(&from) else { continue };
        if meta.is_dir() {
            copy_tree(&from, &to, depth + 1, overwrite, budget)?;
        } else if meta.is_file() {
            budget.files += 1;
            budget.bytes += meta.len();
            if budget.files > MAX_FILES || budget.bytes > MAX_BYTES {
                return Err(format!("这个 Skill 文件夹太大了（超过 {MAX_FILES} 个文件或 {} MB），是不是选到了别的文件夹？", MAX_BYTES / 1024 / 1024));
            }
            if !overwrite && to.exists() {
                continue;
            }
            fs::copy(&from, &to).map_err(|e| format!("复制不了 {}：{e}", from.display()))?;
        }
    }
    Ok(())
}

/// 先写到旁边的临时文件夹，成功了再换上去：中途失败不会留下半个 Skill
fn replace_with(target: &Path, fill: impl FnOnce(&Path) -> Result<(), String>) -> Result<(), String> {
    let staging = target.with_extension("incoming");
    let _ = fs::remove_dir_all(&staging);
    if let Err(e) = fill(&staging) {
        let _ = fs::remove_dir_all(&staging);
        return Err(e);
    }
    let _ = fs::remove_dir_all(target);
    fs::rename(&staging, target).map_err(|e| format!("存不了 Skill 文件夹：{e}"))
}

/// 把本机的 Skill 文件夹整个存一份
#[tauri::command]
pub fn skill_files_from_dir(app: AppHandle, id: String, src: String) -> Result<(), String> {
    let src = PathBuf::from(src);
    if !src.is_dir() {
        return Err(format!("找不到文件夹：{}", src.display()));
    }
    let target = store_dir(&app, &id)?;
    replace_with(&target, |staging| copy_tree(&src, staging, 0, true, &mut Budget { files: 0, bytes: 0 }))
}

#[derive(Deserialize)]
pub struct SkillFile {
    /// 相对 Skill 文件夹，/ 分隔
    path: String,
    data: Vec<u8>,
}

/// 存 zip / GitHub 里读出来的全部文件
#[tauri::command]
pub fn skill_files_put(app: AppHandle, id: String, files: Vec<SkillFile>) -> Result<(), String> {
    let target = store_dir(&app, &id)?;
    write_files(&target, &files)
}

fn write_files(target: &Path, files: &[SkillFile]) -> Result<(), String> {
    if files.len() > MAX_FILES || files.iter().map(|f| f.data.len() as u64).sum::<u64>() > MAX_BYTES {
        return Err("这个 Skill 的文件太多或太大了。".into());
    }
    replace_with(target, |staging| {
        fs::create_dir_all(staging).map_err(|e| format!("建不了目录：{e}"))?;
        for file in files {
            let Some(rel) = safe_rel(&file.path) else { continue };
            let to = staging.join(rel);
            if let Some(parent) = to.parent() {
                fs::create_dir_all(parent).map_err(|e| format!("建不了目录：{e}"))?;
            }
            fs::write(&to, &file.data).map_err(|e| format!("写不了 {}：{e}", file.path))?;
        }
        Ok(())
    })
}

#[derive(Serialize)]
pub struct SkillFileOut {
    path: String,
    data: Vec<u8>,
}

fn read_tree(root: &Path, dir: &Path, depth: usize, out: &mut Vec<SkillFileOut>, budget: &mut Budget) -> Result<(), String> {
    if depth > MAX_DEPTH {
        return Ok(());
    }
    let Ok(entries) = fs::read_dir(dir) else { return Ok(()) };
    let mut entries: Vec<_> = entries.flatten().collect();
    entries.sort_by_key(|e| e.file_name());
    for entry in entries {
        let name = entry.file_name();
        if skip_name(&name.to_string_lossy()) {
            continue;
        }
        let path = entry.path();
        let Ok(meta) = fs::metadata(&path) else { continue };
        if meta.is_dir() {
            read_tree(root, &path, depth + 1, out, budget)?;
        } else if meta.is_file() {
            budget.files += 1;
            budget.bytes += meta.len();
            if budget.files > MAX_FILES || budget.bytes > MAX_BYTES {
                return Err("这个 Skill 的文件太多或太大了。".into());
            }
            let rel = path.strip_prefix(root).map_err(|e| e.to_string())?;
            let rel = rel.components().map(|c| c.as_os_str().to_string_lossy().into_owned()).collect::<Vec<_>>().join("/");
            let data = fs::read(&path).map_err(|e| format!("读不了 {rel}：{e}"))?;
            out.push(SkillFileOut { path: rel, data });
        }
    }
    Ok(())
}

/// 读出存好的完整文件夹（备份用）；没存过就是空的
#[tauri::command]
pub fn skill_files_get(app: AppHandle, id: String) -> Result<Vec<SkillFileOut>, String> {
    let target = store_dir(&app, &id)?;
    let mut out = Vec::new();
    if target.is_dir() {
        read_tree(&target, &target, 0, &mut out, &mut Budget { files: 0, bytes: 0 })?;
    }
    Ok(out)
}

#[tauri::command]
pub fn skill_files_remove(app: AppHandle, id: String) -> Result<(), String> {
    let target = store_dir(&app, &id)?;
    if target.exists() {
        fs::remove_dir_all(&target).map_err(|e| format!("删不掉 Skill 文件夹：{e}"))?;
    }
    Ok(())
}

/// Agent 这一轮要带上的 Skill 文件夹
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillFolder {
    id: String,
    /// 工作目录里 .claude/skills/ 下的名字
    dir: String,
    /// 从本机导入的原文件夹：还没存过完整文件夹时从这里复制
    #[serde(default)]
    source: Option<String>,
}

/// 把完整的 Skill 文件夹放进工作目录的 skills_root（.claude/skills）。已经写好的文件（SKILL.md 等）不覆盖。
/// 某个 Skill 复制失败不影响这一轮，返回失败的说明
pub fn place_folders(app: &AppHandle, skills_root: &Path, folders: &[SkillFolder]) -> Vec<String> {
    let mut problems = Vec::new();
    let mut budget = Budget { files: 0, bytes: 0 };
    for folder in folders.iter().take(60) {
        let Some(rel) = safe_rel(&folder.dir).filter(|r| r.components().count() == 1) else { continue };
        let stored = store_dir(app, &folder.id).ok().filter(|p| p.is_dir());
        let src = stored.or_else(|| folder.source.as_ref().map(PathBuf::from).filter(|p| p.is_dir()));
        let Some(src) = src else { continue };
        if let Err(e) = copy_tree(&src, &skills_root.join(rel), 0, false, &mut budget) {
            problems.push(format!("{}：{e}", folder.dir));
        }
    }
    problems
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("luobo-skill-files-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn reads_back_every_file_with_relative_paths_and_skips_junk() {
        let dir = tmp("read");
        fs::create_dir_all(dir.join("scripts")).unwrap();
        fs::create_dir_all(dir.join("node_modules")).unwrap();
        fs::write(dir.join("SKILL.md"), "# demo").unwrap();
        fs::write(dir.join("scripts").join("run.py"), "print(1)").unwrap();
        fs::write(dir.join("node_modules").join("x.js"), "junk").unwrap();
        let mut out = Vec::new();
        read_tree(&dir, &dir, 0, &mut out, &mut Budget { files: 0, bytes: 0 }).unwrap();
        let paths: Vec<_> = out.iter().map(|f| f.path.as_str()).collect();
        assert_eq!(paths, vec!["SKILL.md", "scripts/run.py"]);
        assert_eq!(out[1].data, b"print(1)");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn copies_whole_folder_without_overwriting_and_skips_junk() {
        let src = tmp("src");
        fs::create_dir_all(src.join("scripts")).unwrap();
        fs::create_dir_all(src.join("node_modules/x")).unwrap();
        fs::create_dir_all(src.join(".git")).unwrap();
        fs::write(src.join("SKILL.md"), "原件").unwrap();
        fs::write(src.join("scripts/push.py"), "print(1)").unwrap();
        fs::write(src.join("logo.png"), [0u8, 1, 2]).unwrap();
        fs::write(src.join("node_modules/x/a.js"), "x").unwrap();
        let dst = tmp("dst");
        fs::create_dir_all(&dst).unwrap();
        fs::write(dst.join("SKILL.md"), "萝卜写的").unwrap();
        copy_tree(&src, &dst, 0, false, &mut Budget { files: 0, bytes: 0 }).unwrap();
        assert_eq!(fs::read_to_string(dst.join("SKILL.md")).unwrap(), "萝卜写的");
        assert_eq!(fs::read_to_string(dst.join("scripts/push.py")).unwrap(), "print(1)");
        assert_eq!(fs::read(dst.join("logo.png")).unwrap(), vec![0, 1, 2]);
        assert!(!dst.join("node_modules").exists());
        assert!(!dst.join(".git").exists());
    }

    #[test]
    fn writes_files_safely_and_replaces_atomically() {
        let target = tmp("put");
        write_files(&target, &[
            SkillFile { path: "SKILL.md".into(), data: b"a".to_vec() },
            SkillFile { path: "scripts/run.sh".into(), data: b"echo".to_vec() },
            SkillFile { path: "../evil.txt".into(), data: b"x".to_vec() },
            SkillFile { path: "C:/evil.txt".into(), data: b"x".to_vec() },
        ]).unwrap();
        assert!(target.join("scripts/run.sh").is_file());
        assert!(!target.parent().unwrap().join("evil.txt").exists());
        // 再存一次：旧文件不残留
        write_files(&target, &[SkillFile { path: "SKILL.md".into(), data: b"b".to_vec() }]).unwrap();
        assert!(!target.join("scripts").exists());
        assert_eq!(fs::read_to_string(target.join("SKILL.md")).unwrap(), "b");
        assert_eq!(safe_id("imported:humanizer-zh").unwrap(), "imported_humanizer-zh");
        assert!(safe_id("..").is_err());
    }
}
