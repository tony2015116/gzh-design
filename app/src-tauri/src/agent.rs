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
//!   codex：workspace-write 沙箱，只能写工作目录。
//!
//! 两个 CLI 的结构化输出：
//!   claude -p --output-format stream-json --verbose --include-partial-messages（提示词走 stdin）
//!   codex exec --json … -（提示词走 stdin）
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
const ARTICLE_FILE: &str = "article.md";
/// 作者的写作档案，agent 可以往里加偏好，跑完页面读回来
const PROFILE_FILE: &str = "writer-profile.md";
/// 作者的 Skill 放在这里：Claude Code 会自己发现 .claude/skills/<名字>/SKILL.md
const SKILLS_DIR: &str = ".claude/skills";
/// 以前的版本给 claude 写的 MCP 配置（可能带密钥），现在每轮清掉
const OLD_MCP_FILE: &str = ".luobo-mcp.json";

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
    let names = exe_names(kind);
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
    let keys: &[&str] = if kind == CLAUDE {
        &["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "ANTHROPIC_CUSTOM_HEADERS"]
    } else {
        &["OPENAI_API_KEY", "OPENAI_BASE_URL"]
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

/// 页面送来的附带文件只能落在 .claude/ 下或者就是写作档案；不许绝对路径、不许 ..
fn safe_extra_path(rel: &str) -> Option<PathBuf> {
    use std::path::Component;
    let path = Path::new(rel);
    let parts: Vec<_> = path.components().collect();
    if parts.is_empty() || !parts.iter().all(|c| matches!(c, Component::Normal(_))) {
        return None;
    }
    let first = parts[0].as_os_str().to_str()?;
    if first == ".claude" || (parts.len() == 1 && first == PROFILE_FILE) {
        Some(path.to_path_buf())
    } else {
        None
    }
}

/// 每轮重新放一遍 Skill 和写作档案：作者删掉的 Skill、关掉的档案不能留在目录里
fn sync_extras(dir: &Path, files: &[ExtraFile]) -> Result<(), String> {
    let skills = dir.join(SKILLS_DIR);
    if skills.exists() {
        std::fs::remove_dir_all(&skills).map_err(|e| format!("清不掉旧的 Skill：{e}"))?;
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

/* ---------------- 不用 MCP ---------------- */
//
// 萝卜里的 Agent 只改正文，不加载 MCP 服务器（又慢、又可能带着写入工具和密钥）。
// claude 用 --strict-mcp-config 且不给 --mcp-config，就一个都不加载；
// codex 没有总开关，把它配置里的服务器逐个 enabled=false。终端里的 CLI 不受影响。

/// 服务器名会拼进配置键，只认字母数字 _ -
fn valid_mcp_name(name: &str) -> bool {
    !name.is_empty() && name.len() <= 64 && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

/// ~/.codex/config.toml 里的 [mcp_servers.<名字>]（不含 [mcp_servers.x.env] 这类子表）
fn codex_mcp_names(config: &str) -> Vec<String> {
    let mut names: Vec<String> = Vec::new();
    for line in config.lines() {
        let Some(inner) = line.trim().strip_prefix("[mcp_servers.").and_then(|r| r.split(']').next()) else { continue };
        let name = inner.trim_matches(|c| c == '"' || c == '\'');
        if valid_mcp_name(name) && !names.iter().any(|n| n == name) {
            names.push(name.to_string());
        }
    }
    names
}

/* ---------------- 模型和思考程度 ---------------- */

/// 每个 CLI 认的思考程度
fn efforts(kind: &str) -> &'static [&'static str] {
    if kind == CLAUDE { &["low", "medium", "high", "xhigh", "max"] } else { &["low", "medium", "high", "xhigh"] }
}

/// 模型名只许字母、数字和 . _ - : / @：它会进命令行，Windows 上 .cmd 还要经过 cmd.exe
fn valid_model(model: &str) -> bool {
    !model.is_empty()
        && model.len() <= 80
        && model.chars().all(|c| c.is_ascii_alphanumeric() || "._-:/@".contains(c))
}

/// 这一轮选的模型和思考程度；空的表示「跟着 CLI 自己的配置走」，不替它做主
#[derive(Default)]
pub struct RunOpts {
    pub model: Option<String>,
    pub effort: Option<String>,
    /// codex 自己配置里的 MCP 服务器：在萝卜里一律停用
    pub codex_mcp_off: Vec<String>,
    /// 允许运行命令（Skill 里的脚本要用）：Claude Code 放开 Bash，Codex 的沙箱放开网络
    pub allow_commands: bool,
}

impl RunOpts {
    fn checked(kind: &str, model: Option<String>, effort: Option<String>) -> Result<Self, String> {
        let pick = |v: Option<String>| v.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
        let model = pick(model);
        let effort = pick(effort);
        if let Some(m) = &model {
            if !valid_model(m) {
                return Err(format!("模型名不合法：{m}"));
            }
        }
        if let Some(e) = &effort {
            if !efforts(kind).contains(&e.as_str()) {
                return Err(format!("{kind} 不支持这个思考程度：{e}"));
            }
        }
        Ok(Self { model, effort, codex_mcp_off: Vec::new(), allow_commands: false })
    }
}

#[derive(Serialize)]
pub struct ModelChoice {
    id: String,
    label: String,
}

#[derive(Serialize, Default)]
pub struct ModelList {
    models: Vec<ModelChoice>,
    /// CLI 自己配置里写的模型，「默认」那一项用它说明到底是哪个
    current: Option<String>,
    efforts: Vec<String>,
}

/// claude 的模型用别名，别名跨版本稳定，不用读磁盘
const CLAUDE_MODELS: &[(&str, &str)] = &[("opus", "Opus"), ("sonnet", "Sonnet"), ("haiku", "Haiku"), ("fable", "Fable")];

/// 不用 TOML 解析器读顶层的一个键：只看第一个 [表] 之前的行，
/// 所以 model 不会误中 model_provider，也不会读到 [model_providers.x] 里的 model
fn toml_top_key(text: &str, key: &str) -> Option<String> {
    for line in text.lines() {
        let line = line.trim();
        if line.starts_with('[') {
            break;
        }
        let Some((k, v)) = line.split_once('=') else { continue };
        if k.trim() != key {
            continue;
        }
        let v = v.trim().strip_prefix('"').and_then(|rest| rest.split('"').next())?;
        return Some(v.to_string());
    }
    None
}

/// codex 自己缓存的模型列表（models_cache.json），或配置里指定的模型目录文件：都是 {"models":[{"slug","display_name"}]}
fn codex_catalog(path: &Path) -> Vec<ModelChoice> {
    let Some(json) = std::fs::read_to_string(path).ok().and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok()) else {
        return Vec::new();
    };
    json.get("models")
        .and_then(|m| m.as_array())
        .map(|list| {
            list.iter()
                .filter_map(|m| {
                    let id = m.get("slug")?.as_str()?.to_string();
                    if !valid_model(&id) {
                        return None;
                    }
                    let label = m.get("display_name").and_then(|d| d.as_str()).unwrap_or(&id).to_string();
                    Some(ModelChoice { id, label })
                })
                .collect()
        })
        .unwrap_or_default()
}

fn models_for(kind: &str, home: Option<PathBuf>) -> ModelList {
    let efforts = efforts(kind).iter().map(|e| e.to_string()).collect();
    if kind == CLAUDE {
        return ModelList {
            models: CLAUDE_MODELS.iter().map(|(id, label)| ModelChoice { id: id.to_string(), label: label.to_string() }).collect(),
            current: home
                .and_then(|h| std::fs::read_to_string(h.join(".claude/settings.json")).ok())
                .and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok())
                .and_then(|v| v.get("model")?.as_str().map(str::to_string)),
            efforts,
        };
    }
    // codex 的模型列表每台电脑不一样（cc-switch 之类会把它指到 DeepSeek 等别家），照 codex 自己读的文件来
    let Some(dir) = home.map(|h| h.join(".codex")) else {
        return ModelList { efforts, ..Default::default() };
    };
    let config = std::fs::read_to_string(dir.join("config.toml")).unwrap_or_default();
    let catalog = toml_top_key(&config, "model_catalog_json")
        .map(|p| {
            let p = PathBuf::from(p);
            if p.is_absolute() { p } else { dir.join(p) }
        })
        .filter(|p| p.exists())
        .unwrap_or_else(|| dir.join("models_cache.json"));
    ModelList { models: codex_catalog(&catalog), current: toml_top_key(&config, "model"), efforts }
}

/// 模型菜单里放什么
#[tauri::command(async)]
pub fn agent_models(app: AppHandle, kind: String) -> ModelList {
    models_for(&kind, app.path().home_dir().ok())
}

/* ---------------- 启动参数 ---------------- */

/// 除提示词以外的全部参数（提示词走 stdin，见 feed_prompt）
fn build_args(kind: &str, dir: &str, resume: Option<&str>, opts: &RunOpts) -> Vec<String> {
    let s = str::to_string;
    if kind == CLAUDE {
        let mut args = vec![
            s("-p"),
            s("--output-format"),
            s("stream-json"),
            // -p 下用 stream-json 必须带 --verbose，否则直接拒绝启动
            s("--verbose"),
            // 逐字输出，面板上能看到它边想边说
            s("--include-partial-messages"),
            // 自动接受工作目录里的文件改动；不在名单里的工具在 -p 下会被直接拒绝。
            // Bash 只在作者允许运行命令时给（Skill 里的脚本要用）
            s("--permission-mode"),
            s("acceptEdits"),
            s("--allowedTools"),
            if opts.allow_commands { s("Read,Edit,MultiEdit,Write,Glob,Grep,TodoWrite,WebSearch,WebFetch,Bash") } else { s("Read,Edit,MultiEdit,Write,Glob,Grep,TodoWrite,WebSearch,WebFetch") },
            // 不加载任何 MCP 服务器（用户级、项目级都不要）
            s("--strict-mcp-config"),
        ];
        if let Some(m) = &opts.model {
            args.push(s("--model"));
            args.push(m.clone());
        }
        if let Some(e) = &opts.effort {
            args.push(s("--effort"));
            args.push(e.clone());
        }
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
        ];
        if let Some(m) = &opts.model {
            args.push(s("-m"));
            args.push(m.clone());
        }
        // codex 没有 --effort，是配置项；-c 的值按 TOML 解析，解析不了就当字符串——不加引号，
        // 免得 Windows 上经过 cmd.exe 时引号被吃掉或转义出错
        if let Some(e) = &opts.effort {
            args.push(s("-c"));
            args.push(format!("model_reasoning_effort={e}"));
        }
        // workspace-write 沙箱本来就能在工作目录里跑命令；允许运行命令时再放开网络（脚本可能要联网）
        if opts.allow_commands {
            args.push(s("-c"));
            args.push(s("sandbox_workspace_write.network_access=true"));
        }
        for name in &opts.codex_mcp_off {
            args.push(s("-c"));
            args.push(format!("mcp_servers.{name}.enabled=false"));
        }
        args.push(s("-C"));
        args.push(s(dir));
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
    [CLAUDE, CODEX]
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
    /// 选的模型；空 = 跟着 CLI 自己的配置
    #[serde(default)]
    model: Option<String>,
    /// 思考程度；空 = 跟着 CLI 自己的配置
    #[serde(default)]
    effort: Option<String>,
    /// 作者的 Skill（.claude/skills/…）和写作档案（writer-profile.md）
    #[serde(default)]
    files: Vec<ExtraFile>,
    /// 允许 Agent 运行命令（Skill 里的脚本）
    #[serde(default)]
    allow_commands: bool,
    /// Skill 的完整文件夹（脚本、模板……），复制进 .claude/skills/
    #[serde(default)]
    skill_folders: Vec<crate::skill_files::SkillFolder>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunStarted {
    run_id: String,
    dir: String,
}

#[tauri::command(async)]
pub fn agent_run(app: AppHandle, state: State<'_, AgentState>, request: RunRequest) -> Result<RunStarted, String> {
    let RunRequest { kind, article_id, markdown, guide, prompt, resume, model, effort, files, allow_commands, skill_folders } = request;
    if kind != CLAUDE && kind != CODEX {
        return Err(format!("不认识的 agent：{kind}"));
    }
    if prompt.trim().is_empty() {
        return Err("要说点什么它才知道改哪儿".into());
    }
    let bin = resolve(&app, &kind).ok_or_else(|| {
        let probe = if cfg!(windows) { "where" } else { "which" };
        format!("没找到 {kind}：PATH 和常见安装位置里都没有。装过的话，在终端里运行 `{probe} {kind}` 看看。")
    })?;

    let dir = workspace(&app, &article_id)?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("建不了工作目录：{e}"))?;
    std::fs::write(dir.join(ARTICLE_FILE), &markdown).map_err(|e| format!("写不了 article.md：{e}"))?;
    for name in ["CLAUDE.md", "AGENTS.md"] {
        std::fs::write(dir.join(name), &guide).map_err(|e| format!("写不了 {name}：{e}"))?;
    }
    sync_extras(&dir, &files)?;
    // 某个 Skill 的完整文件夹没复制成也不耽误这一轮：说明和资料已经写好了
    for problem in crate::skill_files::place_folders(&app, &dir.join(SKILLS_DIR), &skill_folders) {
        eprintln!("Skill 文件夹没放进工作目录：{problem}");
    }
    let _ = std::fs::remove_file(dir.join(OLD_MCP_FILE));
    let dir_text = dir.display().to_string();

    let mut cmd = Command::new(&bin);
    let mut opts = RunOpts::checked(&kind, model, effort)?;
    opts.allow_commands = allow_commands;
    if kind == CODEX {
        if let Ok(home) = app.path().home_dir() {
            opts.codex_mcp_off = codex_mcp_names(&std::fs::read_to_string(home.join(".codex/config.toml")).unwrap_or_default());
        }
    }
    cmd.args(build_args(&kind, &dir_text, resume.as_deref(), &opts))
        .current_dir(&dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(path_env) = login_path() {
        cmd.env("PATH", path_env);
    }
    scrub_env(&mut cmd, &kind);
    no_console(&mut cmd);
    own_process_group(&mut cmd);
    let mut child = cmd.spawn().map_err(|e| format!("启动不了 {}：{e}", bin.display()))?;
    feed_prompt(&mut child, prompt);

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
    fn 允许运行命令时_claude_给_bash_codex_放开网络() {
        let on = RunOpts { allow_commands: true, ..RunOpts::default() };
        let claude = build_args(CLAUDE, "/w", None, &on);
        let tools = claude.iter().position(|a| a == "--allowedTools").unwrap();
        assert!(claude[tools + 1].ends_with(",Bash"));
        let codex = build_args(CODEX, "/w", None, &on);
        assert!(codex.contains(&"sandbox_workspace_write.network_access=true".to_string()));
        assert!(codex.contains(&"workspace-write".to_string()), "仍然只能写工作目录");
        let off = build_args(CODEX, "/w", None, &RunOpts::default());
        assert!(!off.iter().any(|a| a.contains("network_access")));
    }

    #[test]
    fn claude_流式输出带_verbose_且不给_shell() {
        let args = build_args(CLAUDE, "/w", None, &RunOpts::default());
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
        let again = build_args(CLAUDE, "/w", Some("sess-1"), &RunOpts::default());
        let i = again.iter().position(|a| a == "--resume").unwrap();
        assert_eq!(again[i + 1], "sess-1");
    }

    #[test]
    fn codex_只能写工作目录_全局选项在_resume_前面_提示词走_stdin() {
        let args = build_args(CODEX, "/w", Some("t-1"), &RunOpts::default());
        let sandbox = args.iter().position(|a| a == "--sandbox").unwrap();
        assert_eq!(args[sandbox + 1], "workspace-write");
        let resume = args.iter().position(|a| a == "resume").unwrap();
        assert!(sandbox < resume && args.iter().position(|a| a == "--json").unwrap() < resume);
        assert_eq!(args.last().unwrap(), "-");
        assert!(!args.iter().any(|a| a.contains("dangerously")));
    }

    #[test]
    fn 选了模型和思考程度才带参数_没选不替_cli_做主() {
        let bare = build_args(CODEX, "/w", None, &RunOpts::default());
        assert!(!bare.contains(&"-m".to_string()));
        assert!(!bare.iter().any(|a| a.starts_with("model_reasoning_effort")));

        let opts = RunOpts::checked(CODEX, Some(" gpt-6.2-sol ".into()), Some("high".into())).unwrap();
        let codex = build_args(CODEX, "/w", Some("t-1"), &opts);
        let m = codex.iter().position(|a| a == "-m").unwrap();
        assert_eq!(codex[m + 1], "gpt-6.2-sol");
        assert!(codex.contains(&"model_reasoning_effort=high".to_string()));
        assert!(m < codex.iter().position(|a| a == "resume").unwrap(), "全局选项在 resume 前面");

        let opts = RunOpts::checked(CLAUDE, Some("opus".into()), Some("max".into())).unwrap();
        let claude = build_args(CLAUDE, "/w", None, &opts);
        assert_eq!(claude[claude.iter().position(|a| a == "--model").unwrap() + 1], "opus");
        assert_eq!(claude[claude.iter().position(|a| a == "--effort").unwrap() + 1], "max");

        // 空白当没选
        let blank = RunOpts::checked(CLAUDE, Some("  ".into()), Some("".into())).unwrap();
        assert!(blank.model.is_none() && blank.effort.is_none());
        // 进命令行的东西要干净
        assert!(RunOpts::checked(CODEX, Some("gpt & calc".into()), None).is_err());
        assert!(RunOpts::checked(CODEX, Some("a\"b".into()), None).is_err());
        assert!(RunOpts::checked(CODEX, None, Some("max".into())).is_err(), "codex 没有 max");
    }

    #[test]
    fn 萝卜里不加载_mcp() {
        let claude = build_args(CLAUDE, "/w", None, &RunOpts::default());
        assert!(claude.contains(&"--strict-mcp-config".to_string()));
        assert!(!claude.contains(&"--mcp-config".to_string()), "只给 strict 不给配置 = 一个都不加载");

        let config = "model = \"x\"\n[mcp_servers.context7]\ncommand = \"npx\"\n[mcp_servers.context7.env]\nK = \"v\"\n[mcp_servers.\"figma\"]\nurl = \"https://x\"\n[mcp_servers.\"bad name\"]\n[other]\n";
        let names = codex_mcp_names(config);
        assert_eq!(names, ["context7", "figma"]);
        let opts = RunOpts { codex_mcp_off: names, ..Default::default() };
        let codex = build_args(CODEX, "/w", Some("t-1"), &opts);
        let sets: Vec<&String> = codex.windows(2).filter(|w| w[0] == "-c").map(|w| &w[1]).collect();
        assert!(sets.contains(&&"mcp_servers.context7.enabled=false".to_string()));
        assert!(sets.contains(&&"mcp_servers.figma.enabled=false".to_string()));
        assert!(codex.iter().position(|a| a == "mcp_servers.figma.enabled=false").unwrap() < codex.iter().position(|a| a == "resume").unwrap());
    }

    #[test]
    fn 读_codex_配置里的模型和模型目录() {
        let toml = "model_provider = \"custom\"\nmodel = \"deepseek-v4-flash\" # 注释\n\n[model_providers.custom]\nmodel = \"不该读到\"\n";
        assert_eq!(toml_top_key(toml, "model").as_deref(), Some("deepseek-v4-flash"));
        assert_eq!(toml_top_key(toml, "model_provider").as_deref(), Some("custom"));
        assert_eq!(toml_top_key("[x]\nmodel = \"a\"", "model"), None);

        let home = std::env::temp_dir().join(format!("luobo-models-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        std::fs::create_dir_all(home.join(".codex")).unwrap();
        std::fs::write(home.join(".codex/config.toml"), "model = \"gpt-6.2-sol\"\n").unwrap();
        std::fs::write(
            home.join(".codex/models_cache.json"),
            r#"{"models":[{"slug":"gpt-6.2-sol","display_name":"GPT-6.2 Sol"},{"slug":"bad name"}]}"#,
        )
        .unwrap();
        let list = models_for(CODEX, Some(home.clone()));
        assert_eq!(list.current.as_deref(), Some("gpt-6.2-sol"));
        assert_eq!(list.models.len(), 1, "不合法的模型名不放进菜单");
        assert_eq!(list.models[0].label, "GPT-6.2 Sol");
        assert_eq!(list.efforts, ["low", "medium", "high", "xhigh"]);
        let claude = models_for(CLAUDE, Some(home.clone()));
        assert!(claude.models.iter().any(|m| m.id == "opus"));
        assert!(claude.efforts.contains(&"max".to_string()));
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn 附带文件只能写在_claude_目录或写作档案() {
        assert!(safe_extra_path(".claude/skills/title/SKILL.md").is_some());
        assert!(safe_extra_path("writer-profile.md").is_some());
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
        sync_extras(&dir, &[file(".claude/skills/b/SKILL.md", "b")]).unwrap();
        assert!(!dir.join(".claude/skills/a").exists());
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
