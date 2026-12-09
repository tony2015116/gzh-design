//! 在本机跑命令行 agent（claude / codex），把它的输出转给页面。
//!
//! 做法参考 Mars 编辑器（whyubel1eve/Mars-Editor-APP，MIT License）的 src-tauri/src/agent.rs：
//! 不接任何模型 API，跑的是用户自己电脑上已经装好、已经登录的 CLI，用的是用户自己的账号和配置。
//!
//! 和 Mars 不同的地方：萝卜的文章存在页面的 IndexedDB 里，不是磁盘上的文件。所以每篇文章在
//! 应用数据目录下有一个自己的工作目录（agent/<文章 id>/），每轮开始前页面把当前正文写进
//! article.md，CLI 在这个目录里改它，跑完页面再读回来。
//!
//! 权限也比 Mars 收得紧：这里的 agent 只需要改一个 Markdown 文件——
//!   claude：acceptEdits，只放行读写文件和搜索类工具，不给 shell；
//!   codex：workspace-write 沙箱，只能写工作目录；
//!   gemini（agy）：accept-edits，只自动放行改文件，无界面下其他要审批的操作一律拒绝。
//!
//! 三个 CLI 的结构化输出：
//!   claude -p --output-format stream-json --verbose --include-partial-messages（提示词走 stdin）
//!   codex exec --json … -（提示词走 stdin）
//!   agy -p <提示词> --output-format stream-json --mode accept-edits（Gemini：谷歌用 Antigravity CLI
//!   取代了个人版 Gemini CLI；agy 是原生可执行文件，提示词直接作参数，不经 stdin）
//! 事件格式完全不同，翻译成同一条时间线是页面的事（src/features/agent/agentEvents.ts）。
use std::collections::HashMap;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};

const CLAUDE: &str = "claude";
const CODEX: &str = "codex";
/// 面板上叫 Gemini，实际跑的是 Antigravity CLI
const GEMINI: &str = "gemini";
const KINDS: [&str; 3] = [CLAUDE, CODEX, GEMINI];
const ARTICLE_FILE: &str = "article.md";
/// 作者的写作档案，agent 可以往里加偏好，跑完页面读回来
const PROFILE_FILE: &str = "writer-profile.md";
/// 作者的 Skill 放在这里：Claude Code 会自己发现 .claude/skills/<名字>/SKILL.md
const SKILLS_DIR: &str = ".claude/skills";
/// Antigravity CLI 从这里发现工作区里的 Skill
const AGENTS_SKILLS_DIR: &str = ".agents/skills";

/// 每种 agent 对应的可执行文件名
fn bin_name(kind: &str) -> &str {
    if kind == GEMINI { "agy" } else { kind }
}

/// 正在跑的进程，「停止」要找得到它们
#[derive(Default)]
pub struct AgentState(pub Mutex<HashMap<String, Child>>);

static RUN_SEQ: AtomicU64 = AtomicU64::new(1);

/* ---------------- 找到可执行文件 ---------------- */

/// 从「访达 / 开始菜单」启动的 GUI 程序拿不到用户 shell 里的 PATH（nvm、homebrew、~/.local/bin 都不在），
/// 所以在 macOS / Linux 上借一个登录 + 交互 shell 问一下真正的 PATH。Windows 没这个问题。
fn ask_shell() -> Option<String> {
    #[cfg(unix)]
    {
        let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".into());
        let fish = Path::new(&shell).file_name().and_then(|n| n.to_str()) == Some("fish");
        let script = if fish { "string join : $PATH" } else { "printf %s \"$PATH\"" };
        let out = Command::new(&shell)
            .args(["-l", "-i", "-c", script])
            .stdin(Stdio::null())
            .output()
            .ok()?;
        let text = String::from_utf8_lossy(&out.stdout);
        // rc 文件可能自己打印欢迎语，要的是最后一段
        text.lines().rev().find(|l| l.contains('/')).map(|s| s.trim().to_string())
    }
    #[cfg(not(unix))]
    {
        std::env::var("PATH").ok()
    }
}

static PATH_CACHE: OnceLock<Option<String>> = OnceLock::new();

fn login_path() -> Option<String> {
    PATH_CACHE.get_or_init(ask_shell).clone()
}

fn exe_names(kind: &str) -> Vec<String> {
    if cfg!(windows) {
        vec![format!("{kind}.exe"), format!("{kind}.cmd"), kind.to_string()]
    } else {
        vec![kind.to_string()]
    }
}

fn find_in_dirs(dirs: impl IntoIterator<Item = PathBuf>, names: &[String]) -> Option<PathBuf> {
    for dir in dirs {
        for name in names {
            let p = dir.join(name);
            if p.is_file() {
                return Some(p);
            }
        }
    }
    None
}

/// PATH 里没有时再找的常见安装位置
fn fallback_dirs(app: &AppHandle) -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = Vec::new();
    #[cfg(not(windows))]
    {
        dirs.push(PathBuf::from("/opt/homebrew/bin"));
        dirs.push(PathBuf::from("/usr/local/bin"));
        #[cfg(target_os = "linux")]
        {
            dirs.push(PathBuf::from("/home/linuxbrew/.linuxbrew/bin"));
            dirs.push(PathBuf::from("/snap/bin"));
        }
        if let Ok(home) = app.path().home_dir() {
            for rel in [".local/bin", ".bun/bin", ".npm-global/bin", ".volta/bin", ".local/share/pnpm"] {
                dirs.push(home.join(rel));
            }
            if let Ok(entries) = std::fs::read_dir(home.join(".nvm/versions/node")) {
                for e in entries.flatten() {
                    dirs.push(e.path().join("bin"));
                }
            }
        }
    }
    #[cfg(windows)]
    {
        // npm i -g 的 shim 直接放在 prefix 目录里
        if let Ok(appdata) = std::env::var("APPDATA") {
            dirs.push(PathBuf::from(&appdata).join("npm"));
        }
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            dirs.push(PathBuf::from(&local).join("Programs"));
            dirs.push(PathBuf::from(&local).join("Volta\\bin"));
        }
        if let Ok(pf) = std::env::var("ProgramFiles") {
            dirs.push(PathBuf::from(&pf).join("nodejs"));
        }
        if let Ok(home) = app.path().home_dir() {
            // claude 官方 Windows 安装脚本把 claude.exe 放在 ~/.local/bin
            for rel in [".local\\bin", "scoop\\shims", ".bun\\bin"] {
                dirs.push(home.join(rel));
            }
        }
    }
    dirs
}

fn resolve(app: &AppHandle, kind: &str) -> Option<PathBuf> {
    let mut names = exe_names(bin_name(kind));
    // agy 的提示词放在参数里，只认原生可执行文件：.cmd 会经由 cmd.exe，参数里的用户输入不安全
    if kind == GEMINI {
        names.retain(|n| !n.to_ascii_lowercase().ends_with(".cmd"));
    }
    if let Some(path_env) = login_path() {
        if let Some(p) = find_in_dirs(std::env::split_paths(&path_env), &names) {
            return Some(p);
        }
    }
    find_in_dirs(fallback_dirs(app), &names)
}

/* ---------------- Windows / 进程组 ---------------- */

/// .cmd 会经由 cmd.exe 启动，不加这个会闪一个黑色控制台窗口
#[cfg(windows)]
fn no_console(cmd: &mut Command) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    cmd.creation_flags(CREATE_NO_WINDOW);
}
#[cfg(not(windows))]
fn no_console(_cmd: &mut Command) {}

/// 自成一个进程组，「停止」时连同它起的子进程一起结束
#[cfg(unix)]
fn own_process_group(cmd: &mut Command) {
    use std::os::unix::process::CommandExt;
    cmd.process_group(0);
}
#[cfg(not(unix))]
fn own_process_group(_cmd: &mut Command) {}

fn kill_tree(child: &mut Child) {
    #[cfg(windows)]
    {
        let mut c = Command::new("taskkill");
        c.args(["/PID", &child.id().to_string(), "/T", "/F"])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        no_console(&mut c);
        let _ = c.status();
    }
    #[cfg(unix)]
    {
        let _ = Command::new("kill")
            .args(["-KILL", &format!("-{}", child.id())])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
    let _ = child.kill();
}

/// 这些环境变量会让 CLI 不用自己登录的账号、改走别的 key / 网关；身份交给 CLI 自己的配置决定
fn scrub_env(cmd: &mut Command, kind: &str) {
    let keys: &[&str] = match kind {
        CLAUDE => &["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "ANTHROPIC_CUSTOM_HEADERS"],
        CODEX => &["OPENAI_API_KEY", "OPENAI_BASE_URL"],
        // agy 用的是交互登录缓存下来的谷歌账号，不读这些 key；不动它们
        _ => &[],
    };
    for key in keys {
        cmd.env_remove(key);
    }
}

/* ---------------- 工作目录 ---------------- */

/// 文章 id 只留字母数字和 - _，防止拼出工作目录以外的路径
fn safe_id(article_id: &str) -> Option<String> {
    let id: String = article_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(80)
        .collect();
    if id.is_empty() { None } else { Some(id) }
}

fn workspace(app: &AppHandle, article_id: &str) -> Result<PathBuf, String> {
    let id = safe_id(article_id).ok_or("文章 id 不合法")?;
    let base = app.path().app_data_dir().map_err(|e| e.to_string())?;
    Ok(base.join("agent").join(id))
}

/// 页面送来的附带文件只能落在 .claude/、.agents/ 下或者就是写作档案；不许绝对路径、不许 ..
fn safe_extra_path(rel: &str) -> Option<PathBuf> {
    use std::path::Component;
    let path = Path::new(rel);
    let parts: Vec<_> = path.components().collect();
    if parts.is_empty() || !parts.iter().all(|c| matches!(c, Component::Normal(_))) {
        return None;
    }
    let first = parts[0].as_os_str().to_str()?;
    if first == ".claude" || first == ".agents" || (parts.len() == 1 && first == PROFILE_FILE) {
        Some(path.to_path_buf())
    } else {
        None
    }
}

/// 每轮重新放一遍 Skill 和写作档案：作者删掉的 Skill、关掉的档案不能留在目录里
fn sync_extras(dir: &Path, files: &[ExtraFile]) -> Result<(), String> {
    for root in [SKILLS_DIR, AGENTS_SKILLS_DIR] {
        let skills = dir.join(root);
        if skills.exists() {
            std::fs::remove_dir_all(&skills).map_err(|e| format!("清不掉旧的 Skill：{e}"))?;
        }
    }
    let profile = dir.join(PROFILE_FILE);
    if profile.exists() {
        std::fs::remove_file(&profile).map_err(|e| format!("清不掉旧的写作档案：{e}"))?;
    }
    for file in files {
        let rel = safe_extra_path(&file.path).ok_or_else(|| format!("不允许写这个位置：{}", file.path))?;
        let target = dir.join(rel);
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent).map_err(|e| format!("建不了目录：{e}"))?;
        }
        std::fs::write(&target, &file.content).map_err(|e| format!("写不了 {}：{e}", file.path))?;
    }
    Ok(())
}

/* ---------------- 启动参数 ---------------- */

/// 启动参数。claude / codex 的提示词走 stdin（见 feed_prompt），agy 的提示词就是 -p 的值
fn build_args(kind: &str, dir: &str, resume: Option<&str>, prompt: &str) -> Vec<String> {
    let s = str::to_string;
    if kind == GEMINI {
        let mut args = vec![
            s("-p"),
            s(prompt),
            s("--output-format"),
            s("stream-json"),
            // 只自动放行改文件；无界面时其他要审批的操作被软拒绝，不会卡住
            s("--mode"),
            s("accept-edits"),
        ];
        if let Some(id) = resume {
            args.push(s("--conversation"));
            args.push(s(id));
        }
        return args;
    }
    if kind == CLAUDE {
        let mut args = vec![
            s("-p"),
            s("--output-format"),
            s("stream-json"),
            // -p 下用 stream-json 必须带 --verbose，否则直接拒绝启动
            s("--verbose"),
            // 逐字输出，面板上能看到它边想边说
            s("--include-partial-messages"),
            // 自动接受工作目录里的文件改动；不在名单里的工具（比如 Bash）在 -p 下会被直接拒绝
            s("--permission-mode"),
            s("acceptEdits"),
            s("--allowedTools"),
            s("Read,Edit,MultiEdit,Write,Glob,Grep,TodoWrite,WebSearch,WebFetch"),
        ];
        if let Some(id) = resume {
            args.push(s("--resume"));
            args.push(s(id));
        }
        args
    } else {
        // codex 的全局选项必须写在 resume 子命令前面
        let mut args = vec![
            s("exec"),
            s("--json"),
            s("--skip-git-repo-check"),
            // 只能写工作目录
            s("--sandbox"),
            s("workspace-write"),
            s("-C"),
            s(dir),
        ];
        if let Some(id) = resume {
            args.push(s("resume"));
            args.push(s(id));
        }
        // `-` 表示从 stdin 读提示词
        args.push(s("-"));
        args
    }
}

/// 提示词从 stdin 喂进去：Windows 上 npm 装的 CLI 是 .cmd 批处理，命令行里放不下换行，也有 8191 字长度上限
fn feed_prompt(child: &mut Child, prompt: String) {
    let Some(mut stdin) = child.stdin.take() else { return };
    std::thread::spawn(move || {
        use std::io::Write;
        let _ = stdin.write_all(prompt.as_bytes());
        // 写完即关闭，CLI 等的就是这个 EOF
    });
}

/* ---------------- 命令 ---------------- */

#[derive(Serialize)]
pub struct AgentInfo {
    kind: String,
    bin: Option<String>,
}

#[tauri::command(async)]
pub fn agent_probe(app: AppHandle) -> Vec<AgentInfo> {
    KINDS
        .iter()
        .map(|kind| AgentInfo {
            kind: kind.to_string(),
            bin: resolve(&app, kind).map(|p| p.display().to_string()),
        })
        .collect()
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct AgentEvent {
    run_id: String,
    kind: String,
    stream: &'static str,
    line: String,
}

fn emit(app: &AppHandle, run_id: &str, kind: &str, stream: &'static str, line: String) {
    let _ = app.emit(
        "agent:event",
        AgentEvent { run_id: run_id.to_string(), kind: kind.to_string(), stream, line },
    );
}

fn reap(app: &AppHandle, run_id: &str) -> String {
    let state = app.state::<AgentState>();
    let child = state.0.lock().ok().and_then(|mut m| m.remove(run_id));
    match child {
        Some(mut c) => match c.wait() {
            Ok(s) => s.code().map(|c| c.to_string()).unwrap_or_else(|| s.to_string()),
            Err(e) => e.to_string(),
        },
        None => "stopped".to_string(),
    }
}

#[derive(Deserialize)]
pub struct ExtraFile {
    /// 相对工作目录的路径
    path: String,
    content: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunRequest {
    kind: String,
    article_id: String,
    /// 当前正文，写进 article.md
    markdown: String,
    /// 写进 CLAUDE.md / AGENTS.md 的说明（萝卜的 Markdown 语法）
    guide: String,
    prompt: String,
    resume: Option<String>,
    /// 作者的 Skill（.claude/skills/…）和写作档案（writer-profile.md）
    #[serde(default)]
    files: Vec<ExtraFile>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunStarted {
    run_id: String,
    dir: String,
}

#[tauri::command(async)]
pub fn agent_run(app: AppHandle, state: State<'_, AgentState>, request: RunRequest) -> Result<RunStarted, String> {
    let RunRequest { kind, article_id, markdown, guide, prompt, resume, files } = request;
    if !KINDS.contains(&kind.as_str()) {
        return Err(format!("不认识的 agent：{kind}"));
    }
    if prompt.trim().is_empty() {
        return Err("要说点什么它才知道改哪儿".into());
    }
    let bin = resolve(&app, &kind).ok_or_else(|| {
        let probe = if cfg!(windows) { "where" } else { "which" };
        let name = bin_name(&kind);
        format!("没找到 {name}：PATH 和常见安装位置里都没有。装过的话，在终端里运行 `{probe} {name}` 看看。")
    })?;

    let dir = workspace(&app, &article_id)?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("建不了工作目录：{e}"))?;
    std::fs::write(dir.join(ARTICLE_FILE), &markdown).map_err(|e| format!("写不了 article.md：{e}"))?;
    for name in ["CLAUDE.md", "AGENTS.md"] {
        std::fs::write(dir.join(name), &guide).map_err(|e| format!("写不了 {name}：{e}"))?;
    }
    sync_extras(&dir, &files)?;
    let dir_text = dir.display().to_string();

    let mut cmd = Command::new(&bin);
    let via_stdin = kind != GEMINI;
    cmd.args(build_args(&kind, &dir_text, resume.as_deref(), &prompt))
        .current_dir(&dir)
        .stdin(if via_stdin { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(path_env) = login_path() {
        cmd.env("PATH", path_env);
    }
    scrub_env(&mut cmd, &kind);
    no_console(&mut cmd);
    own_process_group(&mut cmd);
    let mut child = cmd.spawn().map_err(|e| format!("启动不了 {}：{e}", bin.display()))?;
    if via_stdin {
        feed_prompt(&mut child, prompt);
    }

    let run_id = format!("run-{}", RUN_SEQ.fetch_add(1, Ordering::Relaxed));
    let stdout = child.stdout.take().ok_or("拿不到 stdout")?;
    let stderr = child.stderr.take().ok_or("拿不到 stderr")?;
    state.0.lock().map_err(|e| e.to_string())?.insert(run_id.clone(), child);

    {
        let (app, run_id, kind) = (app.clone(), run_id.clone(), kind.clone());
        std::thread::spawn(move || {
            for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                if !line.trim().is_empty() {
                    emit(&app, &run_id, &kind, "stderr", line);
                }
            }
        });
    }
    {
        let (app, run_id, kind) = (app.clone(), run_id.clone(), kind.clone());
        std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                if !line.trim().is_empty() {
                    emit(&app, &run_id, &kind, "stdout", line);
                }
            }
            let code = reap(&app, &run_id);
            emit(&app, &run_id, &kind, "exit", code);
        });
    }
    Ok(RunStarted { run_id, dir: dir_text })
}

/// 跑完以后读回 article.md，或者 agent 改过的写作档案
#[tauri::command(async)]
pub fn agent_read(app: AppHandle, article_id: String, file: Option<String>) -> Result<String, String> {
    let name = match file.as_deref() {
        None | Some(ARTICLE_FILE) => ARTICLE_FILE,
        Some(PROFILE_FILE) => PROFILE_FILE,
        Some(other) => return Err(format!("不能读这个文件：{other}")),
    };
    let path = workspace(&app, &article_id)?.join(name);
    std::fs::read_to_string(&path).map_err(|e| format!("读不了 {name}：{e}"))
}

#[tauri::command]
pub fn agent_stop(state: State<AgentState>, run_id: String) -> Result<(), String> {
    let child = state.0.lock().map_err(|e| e.to_string())?.remove(&run_id);
    if let Some(mut c) = child {
        kill_tree(&mut c);
        let _ = c.wait();
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn claude_流式输出带_verbose_且不给_shell() {
        let args = build_args(CLAUDE, "/w", None, "p");
        assert!(args.contains(&"--verbose".to_string()));
        assert!(args.contains(&"--include-partial-messages".to_string()));
        let mode = args.iter().position(|a| a == "--permission-mode").unwrap();
        assert_eq!(args[mode + 1], "acceptEdits");
        let tools = args.iter().position(|a| a == "--allowedTools").unwrap();
        assert!(!args[tools + 1].contains("Bash"));
        assert!(!args.contains(&"--resume".to_string()));
    }

    #[test]
    fn 续接时才带_resume() {
        let again = build_args(CLAUDE, "/w", Some("sess-1"), "p");
        let i = again.iter().position(|a| a == "--resume").unwrap();
        assert_eq!(again[i + 1], "sess-1");
    }

    #[test]
    fn codex_只能写工作目录_全局选项在_resume_前面_提示词走_stdin() {
        let args = build_args(CODEX, "/w", Some("t-1"), "p");
        let sandbox = args.iter().position(|a| a == "--sandbox").unwrap();
        assert_eq!(args[sandbox + 1], "workspace-write");
        let resume = args.iter().position(|a| a == "resume").unwrap();
        assert!(sandbox < resume && args.iter().position(|a| a == "--json").unwrap() < resume);
        assert_eq!(args.last().unwrap(), "-");
        assert!(!args.iter().any(|a| a.contains("dangerously")));
    }

    #[test]
    fn gemini_走_agy_只放行改文件_提示词作参数_续接用_conversation() {
        assert_eq!(bin_name(GEMINI), "agy");
        let args = build_args(GEMINI, "/w", None, "改一下\n开头");
        assert_eq!(&args[..2], ["-p", "改一下\n开头"]);
        let mode = args.iter().position(|a| a == "--mode").unwrap();
        assert_eq!(args[mode + 1], "accept-edits");
        assert!(!args.iter().any(|a| a.contains("dangerously")));
        assert!(!args.contains(&"--conversation".to_string()));
        let again = build_args(GEMINI, "/w", Some("c-1"), "p");
        let i = again.iter().position(|a| a == "--conversation").unwrap();
        assert_eq!(again[i + 1], "c-1");
    }

    #[test]
    fn 附带文件只能写在_claude_目录或写作档案() {
        assert!(safe_extra_path(".claude/skills/title/SKILL.md").is_some());
        assert!(safe_extra_path("writer-profile.md").is_some());
        assert!(safe_extra_path(".agents/skills/title/SKILL.md").is_some());
        assert!(safe_extra_path("article.md").is_none());
        assert!(safe_extra_path("../x").is_none());
        assert!(safe_extra_path(".claude/../../x").is_none());
        assert!(safe_extra_path("/etc/passwd").is_none());
        assert!(safe_extra_path("CLAUDE.md").is_none());
    }

    #[test]
    fn 每轮重放_skill_和档案_删掉的不留() {
        let dir = std::env::temp_dir().join(format!("luobo-agent-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let file = |p: &str, c: &str| ExtraFile { path: p.into(), content: c.into() };
        sync_extras(&dir, &[file(".claude/skills/a/SKILL.md", "a"), file("writer-profile.md", "p")]).unwrap();
        assert!(dir.join(".claude/skills/a/SKILL.md").exists());
        sync_extras(&dir, &[file(".agents/skills/b/SKILL.md", "b")]).unwrap();
        assert!(!dir.join(".claude/skills/a").exists());
        assert!(dir.join(".agents/skills/b/SKILL.md").exists());
        sync_extras(&dir, &[]).unwrap();
        assert!(!dir.join(".agents/skills/b").exists());
        assert!(!dir.join("writer-profile.md").exists());
        assert!(sync_extras(&dir, &[file("../escape.md", "x")]).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn 文章_id_不能拼出工作目录以外的路径() {
        assert_eq!(safe_id("../../etc").as_deref(), Some("etc"));
        assert_eq!(safe_id("abc-123_x").as_deref(), Some("abc-123_x"));
        assert_eq!(safe_id("../.."), None);
    }
}
