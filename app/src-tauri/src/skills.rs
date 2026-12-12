//! 从本机文件夹导入 Skill。
//!
//! 很多 AI 工具把 Skill 装在同一个地方：~/.agents/skills（`npx skills add` 写这里），另外还有
//! ~/.claude/skills、~/.codex/skills。Magpie 的资源库放在 ~/.config/magpie/library/skills，再用链接
//! （Windows 上是目录联接）放进各个 Agent 的文件夹——所以扫描时要跟着链接走，同一个真实文件夹只算一次。
//! 每个 Skill 是一个文件夹，里面一个 SKILL.md。
//!
//! 萝卜只读文字：SKILL.md 和同文件夹下的 .md / .markdown / .txt 资料。Skill 里附带的脚本不读也不跑，
//! 只告诉页面「这个 Skill 带了脚本」，导入时提醒作者萝卜里只能用文字部分。

use serde::Serialize;
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;

/// 往下找 SKILL.md 最多几层（skills/<名字>/SKILL.md 是 1 层，带分组的仓库 2–3 层）
const MAX_DEPTH: usize = 4;
const MAX_SKILLS: usize = 80;
const MAX_REFERENCES: usize = 30;
const MAX_TEXT_BYTES: u64 = 512 * 1024;
const TEXT_EXTS: [&str; 3] = ["md", "markdown", "txt"];
const SCRIPT_EXTS: [&str; 12] = ["py", "js", "mjs", "cjs", "ts", "sh", "bash", "ps1", "bat", "cmd", "rb", "go"];

#[derive(Serialize)]
pub struct LocalReference {
    /// 相对 Skill 文件夹，/ 分隔
    path: String,
    text: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalSkill {
    /// Skill 文件夹的绝对路径
    dir: String,
    /// 在哪个扫描位置下找到的
    root: String,
    source: String,
    references: Vec<LocalReference>,
    /// 带了脚本（.py / .js / .sh …）：萝卜里只能用文字部分
    has_scripts: bool,
}

fn is_hidden(name: &str) -> bool {
    name.starts_with('.') || name == "node_modules" || name == "__pycache__"
}

fn ext_of(path: &Path) -> String {
    path.extension().and_then(|e| e.to_str()).map(|e| e.to_ascii_lowercase()).unwrap_or_default()
}

fn read_text(path: &Path) -> Option<String> {
    if fs::metadata(path).ok()?.len() > MAX_TEXT_BYTES {
        return None;
    }
    let text = String::from_utf8_lossy(&fs::read(path).ok()?).into_owned();
    Some(text.strip_prefix('\u{feff}').map(String::from).unwrap_or(text))
}

/// 读一个 Skill 文件夹：SKILL.md + 文字资料（不进更深一层另一个 Skill 的文件夹）
pub fn read_skill(dir: &Path, root: &Path) -> Option<LocalSkill> {
    let skill_md = ["SKILL.md", "skill.md", "Skill.md"].iter().map(|n| dir.join(n)).find(|p| p.is_file())?;
    let source = read_text(&skill_md)?;
    let mut references = Vec::new();
    let mut has_scripts = false;
    collect(dir, dir, &skill_md, 0, &mut references, &mut has_scripts);
    references.sort_by(|a, b| a.path.cmp(&b.path));
    references.truncate(MAX_REFERENCES);
    Some(LocalSkill {
        dir: dir.to_string_lossy().into_owned(),
        root: root.to_string_lossy().into_owned(),
        source,
        references,
        has_scripts,
    })
}

fn collect(base: &Path, current: &Path, skill_md: &Path, depth: usize, out: &mut Vec<LocalReference>, has_scripts: &mut bool) {
    if depth > 3 {
        return;
    }
    let Ok(entries) = fs::read_dir(current) else { return };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if is_hidden(&name) {
            continue;
        }
        let path = entry.path();
        // 跟着链接走：Magpie 用链接 / 目录联接把资源库的 Skill 放进各个 Agent 的文件夹
        let Ok(meta) = fs::metadata(&path) else { continue };
        if meta.is_dir() {
            if name == "scripts" || name == "bin" {
                *has_scripts = true;
            }
            // 子文件夹本身是另一个 Skill：不算这个 Skill 的资料
            if path.join("SKILL.md").is_file() {
                continue;
            }
            collect(base, &path, skill_md, depth + 1, out, has_scripts);
        } else if meta.is_file() && path != skill_md {
            let ext = ext_of(&path);
            if SCRIPT_EXTS.contains(&ext.as_str()) {
                *has_scripts = true;
            } else if TEXT_EXTS.contains(&ext.as_str()) && !name.to_ascii_uppercase().starts_with("LICEN") && out.len() < MAX_REFERENCES {
                let Some(text) = read_text(&path) else { continue };
                let rel = path.strip_prefix(base).ok().map(|r| r.to_string_lossy().replace('\\', "/")).unwrap_or(name);
                out.push(LocalReference { path: rel, text });
            }
        }
    }
}

/// 在 root 下面找所有 Skill（root 自己就是一个 Skill 也算）
#[cfg(test)]
fn scan(root: &Path) -> Vec<LocalSkill> {
    scan_with(root, &mut HashSet::new())
}

/// seen：已经找过的真实文件夹（解开链接后），同一个 Skill 从几个地方链过来只算一次，链接绕成圈也不会死循环
fn scan_with(root: &Path, seen: &mut HashSet<PathBuf>) -> Vec<LocalSkill> {
    let mut found = Vec::new();
    walk(root, root, 0, &mut found, seen);
    found.sort_by_key(|skill| skill.dir.to_lowercase());
    found
}

fn walk(root: &Path, current: &Path, depth: usize, found: &mut Vec<LocalSkill>, seen: &mut HashSet<PathBuf>) {
    if depth > MAX_DEPTH || found.len() >= MAX_SKILLS {
        return;
    }
    let real = fs::canonicalize(current).unwrap_or_else(|_| current.to_path_buf());
    if !seen.insert(real) {
        return;
    }
    if let Some(skill) = read_skill(current, root) {
        found.push(skill);
        return;
    }
    let Ok(entries) = fs::read_dir(current) else { return };
    let mut dirs: Vec<PathBuf> = entries
        .flatten()
        .filter(|e| e.path().is_dir())
        .filter(|e| !is_hidden(&e.file_name().to_string_lossy()))
        .map(|e| e.path())
        .collect();
    dirs.sort();
    for dir in dirs {
        walk(root, &dir, depth + 1, found, seen);
    }
}

/// 常见的 Skill 目录里实际存在的那些
#[tauri::command]
pub fn skills_default_dirs(app: AppHandle) -> Vec<String> {
    let Ok(home) = app.path().home_dir() else { return Vec::new() };
    default_dirs(&home, std::env::var_os("XDG_CONFIG_HOME").map(PathBuf::from))
}

/// Magpie 资源库放最前面：同一个 Skill 也被链进了 ~/.claude/skills 等，以资源库里的原件为准
fn default_dirs(home: &Path, xdg_config: Option<PathBuf>) -> Vec<String> {
    let mut dirs = Vec::new();
    if let Some(xdg) = xdg_config.filter(|p| p.is_absolute()) {
        dirs.push(xdg.join("magpie/library/skills"));
    }
    dirs.push(home.join(".config/magpie/library/skills"));
    for rel in [".agents/skills", ".claude/skills", ".codex/skills"] {
        dirs.push(home.join(rel));
    }
    let mut out: Vec<String> = Vec::new();
    for dir in dirs.into_iter().filter(|dir| dir.is_dir()) {
        let text = dir.to_string_lossy().into_owned();
        if !out.contains(&text) {
            out.push(text);
        }
    }
    out
}

#[tauri::command]
pub async fn skills_pick_dir(app: AppHandle) -> Result<Option<String>, String> {
    let Some(picked) = app.dialog().file().set_title("选择放 Skill 的文件夹").blocking_pick_folder() else { return Ok(None) };
    Ok(Some(picked.into_path().map_err(|e| e.to_string())?.to_string_lossy().into_owned()))
}

/// 扫描这些文件夹里的 Skill
#[tauri::command]
pub fn skills_scan(dirs: Vec<String>) -> Vec<LocalSkill> {
    let mut all = Vec::new();
    let mut seen = HashSet::new();
    for dir in dirs.iter().take(8) {
        let root = PathBuf::from(dir);
        if root.is_dir() {
            all.extend(scan_with(&root, &mut seen));
        }
    }
    all
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Magpie 的做法：资源库里放原件，Agent 文件夹里放指向它的链接
    #[cfg(unix)]
    #[test]
    fn follows_links_into_magpie_library_and_counts_each_skill_once() {
        let home = std::env::temp_dir().join(format!("luobo-magpie-{}", std::process::id()));
        let _ = fs::remove_dir_all(&home);
        let library = home.join(".config/magpie/library/skills");
        let skill = library.join("humanizer-zh");
        fs::create_dir_all(skill.join("references")).unwrap();
        fs::write(skill.join("SKILL.md"), "---\nname: humanizer-zh\ndescription: 去 AI 味\n---\n").unwrap();
        fs::write(skill.join("references/rules.md"), "规则").unwrap();
        let claude = home.join(".claude/skills");
        fs::create_dir_all(&claude).unwrap();
        std::os::unix::fs::symlink(&skill, claude.join("humanizer-zh")).unwrap();
        // 链接绕成圈也不卡住
        std::os::unix::fs::symlink(&claude, claude.join("loop")).unwrap();

        // 只扫 Agent 文件夹：跟着链接找到 Skill，资料也读得到
        let linked = scan(&claude);
        assert_eq!(linked.len(), 1);
        assert_eq!(linked[0].references.len(), 1);

        // 默认目录：资源库在最前面；资源库和 Agent 文件夹一起扫，同一个 Skill 只算一次
        let dirs = default_dirs(&home, None);
        assert!(dirs[0].ends_with("magpie/library/skills"), "{dirs:?}");
        assert!(dirs.iter().any(|d| d.ends_with(".claude/skills")));
        let all = skills_scan(dirs);
        assert_eq!(all.len(), 1);
        assert!(all[0].dir.contains("magpie"), "以资源库的原件为准：{}", all[0].dir);
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    fn finds_skills_with_text_references_and_flags_scripts() {
        let root = std::env::temp_dir().join(format!("luobo-skills-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let a = root.join("wechat-title-generator");
        fs::create_dir_all(a.join("references")).unwrap();
        fs::write(a.join("SKILL.md"), "---\nname: wechat-title-generator\ndescription: 标题\n---\n正文").unwrap();
        fs::write(a.join("references/examples.md"), "例子").unwrap();
        fs::write(a.join("LICENSE.txt"), "MIT").unwrap();
        let b = root.join("group/mp-draft-push");
        fs::create_dir_all(b.join("scripts")).unwrap();
        fs::write(b.join("SKILL.md"), "---\nname: mp-draft-push\ndescription: 推送\n---\n").unwrap();
        fs::write(b.join("scripts/push.py"), "print(1)").unwrap();
        fs::create_dir_all(root.join(".hidden/x")).unwrap();
        fs::write(root.join(".hidden/x/SKILL.md"), "---\nname: x\n---").unwrap();

        let found = scan(&root);
        assert_eq!(found.len(), 2);
        let title = found.iter().find(|s| s.dir.ends_with("wechat-title-generator")).unwrap();
        assert!(!title.has_scripts);
        assert_eq!(title.references.iter().map(|r| r.path.as_str()).collect::<Vec<_>>(), vec!["references/examples.md"]);
        let push = found.iter().find(|s| s.dir.ends_with("mp-draft-push")).unwrap();
        assert!(push.has_scripts);
        assert!(push.references.is_empty());
        // 直接指向一个 Skill 文件夹也行（「更新」时就是这样）
        assert_eq!(scan(&a).len(), 1);
        let _ = fs::remove_dir_all(&root);
    }
}
