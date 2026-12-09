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
//! MCP：CLI 自己配好的 MCP 服务器照常加载，作者可以在面板里逐个关掉；萝卜里另加的服务器
//!   claude 写进工作目录的 .luobo-mcp.json 用 --mcp-config 加载，开着的服务器用 mcp__<名字> 放行；
//!   codex 用 -c mcp_servers.<名字>.… 传进去，关掉的用 enabled=false。
//!
//! 两个 CLI 的结构化输出：
//!   claude -p --output-format stream-json --verbose --include-partial-messages（提示词走 stdin）
//!   codex exec --json … -（提示词走 stdin）
//! 事件格式完全不同，翻译成同一条时间线是页面的事（src/features/agent/agentEvents.ts）。
use std::collections::{BTreeMap, HashMap};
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
/// 萝卜里添加的 MCP 服务器，给 claude --mcp-config 用
const MCP_FILE: &str = ".luobo-mcp.json";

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

/// claude 的 MCP 配置文件每轮重写；没有另加的服务器就删掉
fn sync_mcp(dir: &Path, mcp: &McpRequest) -> Result<(), String> {
    let file = dir.join(MCP_FILE);
    if mcp.servers.is_empty() {
        if file.exists() {
            std::fs::remove_file(&file).map_err(|e| format!("清不掉旧的 MCP 配置：{e}"))?;
        }
        return Ok(());
    }
    std::fs::write(&file, claude_mcp_json(&mcp.servers)).map_err(|e| format!("写不了 MCP 配置：{e}"))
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

/* ---------------- MCP ---------------- */

/// 萝卜里添加的一个 MCP 服务器（标准 mcpServers 写法里的一项）
#[derive(Deserialize, Default, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct McpServer {
    name: String,
    /// stdio / http / sse；不写就按有没有 url 判断
    #[serde(default, rename = "type")]
    transport: Option<String>,
    #[serde(default)]
    command: Option<String>,
    #[serde(default)]
    args: Vec<String>,
    #[serde(default)]
    env: BTreeMap<String, String>,
    #[serde(default)]
    url: Option<String>,
    #[serde(default)]
    headers: BTreeMap<String, String>,
}

/// 这一轮的 MCP：另加的服务器 + CLI 自己配的里面哪些开着、哪些关掉
#[derive(Deserialize, Default, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct McpRequest {
    #[serde(default)]
    servers: Vec<McpServer>,
    /// CLI 自己配的、开着的（claude 要放行它的工具）
    #[serde(default)]
    allow: Vec<String>,
    /// CLI 自己配的、作者关掉的
    #[serde(default)]
    block: Vec<String>,
}

/// 服务器名会拼进工具名（mcp__<名字>__…）和配置键，只许字母数字 _ -
fn valid_mcp_name(name: &str) -> bool {
    !name.is_empty() && name.len() <= 40 && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

/// 环境变量名、HTTP 头名
fn valid_key(key: &str) -> bool {
    !key.is_empty() && key.len() <= 80 && key.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

impl McpServer {
    fn is_http(&self) -> bool {
        self.url.is_some()
    }
    fn kind(&self) -> &str {
        match self.transport.as_deref() {
            Some("sse") => "sse",
            _ if self.is_http() => "http",
            _ => "stdio",
        }
    }
    fn strings(&self) -> impl Iterator<Item = &String> {
        self.command.iter().chain(self.args.iter()).chain(self.env.values()).chain(self.url.iter()).chain(self.headers.values())
    }
    fn check(&self) -> Result<(), String> {
        let name = &self.name;
        if !valid_mcp_name(name) {
            return Err(format!("MCP 服务器名只能用字母、数字、_ 和 -：{name}"));
        }
        match (&self.command, &self.url) {
            (Some(c), None) if !c.trim().is_empty() => {}
            (None, Some(u)) if u.starts_with("http://") || u.starts_with("https://") => {}
            _ => return Err(format!("MCP 服务器 {name} 要么写 command（本机启动），要么写 http(s) 的 url")),
        }
        if !self.env.keys().chain(self.headers.keys()).all(|k| valid_key(k)) {
            return Err(format!("MCP 服务器 {name} 的环境变量名或请求头名不合法"));
        }
        if self.strings().any(|v| v.chars().any(char::is_control)) {
            return Err(format!("MCP 服务器 {name} 的配置里有换行或控制字符"));
        }
        Ok(())
    }
}

impl McpRequest {
    fn checked(self) -> Result<Self, String> {
        for server in &self.servers {
            server.check()?;
        }
        if let Some(bad) = self.allow.iter().chain(self.block.iter()).find(|n| !valid_mcp_name(n)) {
            return Err(format!("MCP 服务器名不合法：{bad}"));
        }
        Ok(self)
    }
}

/// claude --mcp-config 认的 JSON
fn claude_mcp_json(servers: &[McpServer]) -> String {
    let mut all = serde_json::Map::new();
    for s in servers {
        let mut one = serde_json::Map::new();
        one.insert("type".into(), s.kind().into());
        if let Some(url) = &s.url {
            one.insert("url".into(), url.clone().into());
            if !s.headers.is_empty() {
                one.insert("headers".into(), serde_json::to_value(&s.headers).unwrap_or_default());
            }
        } else {
            one.insert("command".into(), s.command.clone().unwrap_or_default().into());
            one.insert("args".into(), serde_json::to_value(&s.args).unwrap_or_default());
            if !s.env.is_empty() {
                one.insert("env".into(), serde_json::to_value(&s.env).unwrap_or_default());
            }
        }
        all.insert(s.name.clone(), one.into());
    }
    serde_json::json!({ "mcpServers": all }).to_string()
}

/// codex -c 的值按 TOML 解析。用单引号的字面量字符串：里面不用转义，
/// 也不含双引号——Windows 上 .cmd 经过 cmd.exe 时双引号最容易出错
fn toml_lit(value: &str, server: &str) -> Result<String, String> {
    if value.contains('\'') || value.contains('"') {
        return Err(format!("MCP 服务器 {server} 的配置里有引号，codex 用不了（claude 可以）"));
    }
    Ok(format!("'{value}'"))
}

fn toml_table(map: &BTreeMap<String, String>, server: &str) -> Result<String, String> {
    let items = map.iter().map(|(k, v)| Ok(format!("{k}={}", toml_lit(v, server)?))).collect::<Result<Vec<_>, String>>()?;
    Ok(format!("{{{}}}", items.join(",")))
}

/// codex 的 -c 覆盖项（每项前面要再加一个 -c）
fn codex_mcp_overrides(mcp: &McpRequest) -> Result<Vec<String>, String> {
    let mut out = Vec::new();
    for s in &mcp.servers {
        let key = format!("mcp_servers.{}", s.name);
        if s.kind() == "sse" {
            // codex 只认 streamable http，sse 的服务器跳过，交给 claude
            continue;
        }
        if let Some(url) = &s.url {
            out.push(format!("{key}.url={}", toml_lit(url, &s.name)?));
            if !s.headers.is_empty() {
                out.push(format!("{key}.http_headers={}", toml_table(&s.headers, &s.name)?));
            }
        } else {
            out.push(format!("{key}.command={}", toml_lit(s.command.as_deref().unwrap_or_default(), &s.name)?));
            if !s.args.is_empty() {
                let args = s.args.iter().map(|a| toml_lit(a, &s.name)).collect::<Result<Vec<_>, String>>()?;
                out.push(format!("{key}.args=[{}]", args.join(",")));
            }
            if !s.env.is_empty() {
                out.push(format!("{key}.env={}", toml_table(&s.env, &s.name)?));
            }
        }
        out.push(format!("{key}.enabled=true"));
    }
    for name in &mcp.block {
        out.push(format!("mcp_servers.{name}.enabled=false"));
    }
    Ok(out)
}

/// CLI 自己配好的一个 MCP 服务器（面板里列出来让作者开关）
#[derive(Serialize, Debug)]
pub struct McpInfo {
    name: String,
    /// 命令名或网址，帮作者认出是哪个（不含参数，参数里常有密钥）
    detail: String,
    /// 在 CLI 的配置里本来就停用了
    disabled: bool,
}

fn short_command(command: &str) -> String {
    Path::new(command).file_name().and_then(|n| n.to_str()).unwrap_or(command).to_string()
}

/// 只留网址的协议和主机
fn short_url(url: &str) -> String {
    let rest = url.split_once("://").map(|(_, r)| r).unwrap_or(url);
    rest.split(['/', '?', '#']).next().unwrap_or(rest).to_string()
}

/// ~/.claude.json 顶层的 mcpServers（用户级）
fn claude_mcp_list(home: &Path) -> Vec<McpInfo> {
    let Some(json) = std::fs::read_to_string(home.join(".claude.json")).ok().and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok()) else {
        return Vec::new();
    };
    let Some(servers) = json.get("mcpServers").and_then(|v| v.as_object()) else { return Vec::new() };
    servers
        .iter()
        .filter(|(name, _)| valid_mcp_name(name))
        .map(|(name, v)| {
            let detail = v
                .get("url")
                .and_then(|u| u.as_str())
                .map(short_url)
                .or_else(|| v.get("command").and_then(|c| c.as_str()).map(short_command))
                .unwrap_or_default();
            McpInfo { name: name.clone(), detail, disabled: false }
        })
        .collect()
}

/// ~/.codex/config.toml 里的 [mcp_servers.<名字>]；不用 TOML 解析器，只认表头和表里的 command / url / enabled
fn codex_mcp_list(config: &str) -> Vec<McpInfo> {
    let mut list: Vec<McpInfo> = Vec::new();
    let mut current: Option<usize> = None;
    for raw in config.lines() {
        let line = raw.trim();
        if line.starts_with('[') {
            current = None;
            let Some(inner) = line.strip_prefix("[mcp_servers.").and_then(|r| r.split(']').next()) else { continue };
            let name = inner.trim_matches(|c| c == '"' || c == '\'');
            // [mcp_servers.x.env] 这种子表不是新服务器
            if valid_mcp_name(name) {
                current = list.iter().position(|i| i.name == name).or_else(|| {
                    list.push(McpInfo { name: name.to_string(), detail: String::new(), disabled: false });
                    Some(list.len() - 1)
                });
            }
            continue;
        }
        let (Some(i), Some((k, v))) = (current, line.split_once('=')) else { continue };
        let v = v.trim();
        let text = || v.trim_start_matches(['"', '\'']).split(['"', '\'']).next().unwrap_or("").to_string();
        match k.trim() {
            "command" => list[i].detail = short_command(&text()),
            "url" => list[i].detail = short_url(&text()),
            "enabled" => list[i].disabled = v.starts_with("false"),
            _ => {}
        }
    }
    list
}

fn mcp_for(kind: &str, home: Option<PathBuf>) -> Vec<McpInfo> {
    let Some(home) = home else { return Vec::new() };
    if kind == CLAUDE {
        claude_mcp_list(&home)
    } else {
        codex_mcp_list(&std::fs::read_to_string(home.join(".codex/config.toml")).unwrap_or_default())
    }
}

/// 这一轮选的模型和思考程度；空的表示「跟着 CLI 自己的配置走」，不替它做主
#[derive(Default)]
pub struct RunOpts {
    pub model: Option<String>,
    pub effort: Option<String>,
    pub mcp: McpRequest,
}

impl RunOpts {
    fn with_mcp(mut self, mcp: McpRequest) -> Result<Self, String> {
        self.mcp = mcp.checked()?;
        Ok(self)
    }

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
        Ok(Self { model, effort, mcp: McpRequest::default() })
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
    /// CLI 自己配好的 MCP 服务器
    mcp: Vec<McpInfo>,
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
    let mcp = mcp_for(kind, home.clone());
    let efforts = efforts(kind).iter().map(|e| e.to_string()).collect();
    if kind == CLAUDE {
        return ModelList {
            models: CLAUDE_MODELS.iter().map(|(id, label)| ModelChoice { id: id.to_string(), label: label.to_string() }).collect(),
            current: home
                .and_then(|h| std::fs::read_to_string(h.join(".claude/settings.json")).ok())
                .and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok())
                .and_then(|v| v.get("model")?.as_str().map(str::to_string)),
            efforts,
            mcp,
        };
    }
    // codex 的模型列表每台电脑不一样（cc-switch 之类会把它指到 DeepSeek 等别家），照 codex 自己读的文件来
    let Some(dir) = home.map(|h| h.join(".codex")) else {
        return ModelList { efforts, mcp, ..Default::default() };
    };
    let config = std::fs::read_to_string(dir.join("config.toml")).unwrap_or_default();
    let catalog = toml_top_key(&config, "model_catalog_json")
        .map(|p| {
            let p = PathBuf::from(p);
            if p.is_absolute() { p } else { dir.join(p) }
        })
        .filter(|p| p.exists())
        .unwrap_or_else(|| dir.join("models_cache.json"));
    ModelList { models: codex_catalog(&catalog), current: toml_top_key(&config, "model"), efforts, mcp }
}

/// 模型菜单里放什么
#[tauri::command(async)]
pub fn agent_models(app: AppHandle, kind: String) -> ModelList {
    models_for(&kind, app.path().home_dir().ok())
}

/// 删 CLI 自己配置里的 MCP 服务器：用 CLI 自带的 `mcp remove`，不自己改它的配置文件
fn mcp_remove_args(kind: &str, name: &str) -> Result<Vec<String>, String> {
    if !valid_mcp_name(name) {
        return Err(format!("MCP 服务器名不合法：{name}"));
    }
    Ok(if kind == CLAUDE {
        // 面板里列的是 ~/.claude.json 顶层的用户级服务器
        vec!["mcp".into(), "remove".into(), name.into(), "-s".into(), "user".into()]
    } else if kind == CODEX {
        vec!["mcp".into(), "remove".into(), name.into()]
    } else {
        return Err(format!("不认识的 agent：{kind}"));
    })
}

#[tauri::command(async)]
pub fn agent_mcp_remove(app: AppHandle, kind: String, name: String) -> Result<(), String> {
    let args = mcp_remove_args(&kind, &name)?;
    let bin = resolve(&app, &kind).ok_or_else(|| format!("没找到 {kind}"))?;
    let mut cmd = Command::new(&bin);
    cmd.args(&args).stdin(Stdio::null());
    if let Ok(home) = app.path().home_dir() {
        cmd.current_dir(home);
    }
    if let Some(path_env) = login_path() {
        cmd.env("PATH", path_env);
    }
    no_console(&mut cmd);
    let out = cmd.output().map_err(|e| format!("启动不了 {}：{e}", bin.display()))?;
    if out.status.success() {
        return Ok(());
    }
    let said = [out.stderr, out.stdout].iter().map(|b| String::from_utf8_lossy(b).trim().to_string()).filter(|t| !t.is_empty()).collect::<Vec<_>>().join("\n");
    Err(if said.is_empty() { format!("{kind} mcp remove 没成功") } else { said })
}

/* ---------------- 启动参数 ---------------- */

/// 除提示词以外的全部参数（提示词走 stdin，见 feed_prompt）
fn build_args(kind: &str, dir: &str, resume: Option<&str>, opts: &RunOpts) -> Result<Vec<String>, String> {
    let s = str::to_string;
    if kind == CLAUDE {
        // 开着的 MCP 服务器整个放行（mcp__<名字> 表示这个服务器的全部工具），关掉的直接禁用
        let mut tools = s("Read,Edit,MultiEdit,Write,Glob,Grep,TodoWrite,WebSearch,WebFetch");
        for name in opts.mcp.servers.iter().map(|m| &m.name).chain(opts.mcp.allow.iter()) {
            tools.push_str(&format!(",mcp__{name}"));
        }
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
            tools,
        ];
        if !opts.mcp.block.is_empty() {
            args.push(s("--disallowedTools"));
            args.push(opts.mcp.block.iter().map(|n| format!("mcp__{n}")).collect::<Vec<_>>().join(","));
        }
        if !opts.mcp.servers.is_empty() {
            args.push(s("--mcp-config"));
            args.push(Path::new(dir).join(MCP_FILE).display().to_string());
        }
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
        Ok(args)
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
        for item in codex_mcp_overrides(&opts.mcp)? {
            args.push(s("-c"));
            args.push(item);
        }
        args.push(s("-C"));
        args.push(s(dir));
        if let Some(id) = resume {
            args.push(s("resume"));
            args.push(s(id));
        }
        // `-` 表示从 stdin 读提示词
        args.push(s("-"));
        Ok(args)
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
    /// MCP 服务器（萝卜里加的 + CLI 自己配的开关）
    #[serde(default)]
    mcp: McpRequest,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunStarted {
    run_id: String,
    dir: String,
}

#[tauri::command(async)]
pub fn agent_run(app: AppHandle, state: State<'_, AgentState>, request: RunRequest) -> Result<RunStarted, String> {
    let RunRequest { kind, article_id, markdown, guide, prompt, resume, model, effort, files, mcp } = request;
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
    let dir_text = dir.display().to_string();
    let opts = RunOpts::checked(&kind, model, effort)?.with_mcp(mcp)?;
    sync_mcp(&dir, &opts.mcp)?;

    let mut cmd = Command::new(&bin);
    cmd.args(build_args(&kind, &dir_text, resume.as_deref(), &opts)?)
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
    fn claude_流式输出带_verbose_且不给_shell() {
        let args = build_args(CLAUDE, "/w", None, &RunOpts::default()).unwrap();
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
        let again = build_args(CLAUDE, "/w", Some("sess-1"), &RunOpts::default()).unwrap();
        let i = again.iter().position(|a| a == "--resume").unwrap();
        assert_eq!(again[i + 1], "sess-1");
    }

    #[test]
    fn codex_只能写工作目录_全局选项在_resume_前面_提示词走_stdin() {
        let args = build_args(CODEX, "/w", Some("t-1"), &RunOpts::default()).unwrap();
        let sandbox = args.iter().position(|a| a == "--sandbox").unwrap();
        assert_eq!(args[sandbox + 1], "workspace-write");
        let resume = args.iter().position(|a| a == "resume").unwrap();
        assert!(sandbox < resume && args.iter().position(|a| a == "--json").unwrap() < resume);
        assert_eq!(args.last().unwrap(), "-");
        assert!(!args.iter().any(|a| a.contains("dangerously")));
    }

    #[test]
    fn 选了模型和思考程度才带参数_没选不替_cli_做主() {
        let bare = build_args(CODEX, "/w", None, &RunOpts::default()).unwrap();
        assert!(!bare.contains(&"-m".to_string()));
        assert!(!bare.iter().any(|a| a.starts_with("model_reasoning_effort")));

        let opts = RunOpts::checked(CODEX, Some(" gpt-6.2-sol ".into()), Some("high".into())).unwrap();
        let codex = build_args(CODEX, "/w", Some("t-1"), &opts).unwrap();
        let m = codex.iter().position(|a| a == "-m").unwrap();
        assert_eq!(codex[m + 1], "gpt-6.2-sol");
        assert!(codex.contains(&"model_reasoning_effort=high".to_string()));
        assert!(m < codex.iter().position(|a| a == "resume").unwrap(), "全局选项在 resume 前面");

        let opts = RunOpts::checked(CLAUDE, Some("opus".into()), Some("max".into())).unwrap();
        let claude = build_args(CLAUDE, "/w", None, &opts).unwrap();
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

    fn mcp(json: &str) -> McpRequest {
        serde_json::from_str::<McpRequest>(json).unwrap()
    }

    #[test]
    fn claude_的_mcp_放行开着的_禁掉关掉的_另加的写进配置文件() {
        let req = mcp(r#"{"servers":[{"name":"fetch","command":"uvx","args":["mcp-server-fetch"]},{"name":"docs","url":"https://x.dev/mcp","headers":{"Authorization":"Bearer k"}}],"allow":["github"],"block":["slack"]}"#);
        let opts = RunOpts::default().with_mcp(req).unwrap();
        let args = build_args(CLAUDE, "/w", None, &opts).unwrap();
        let tools = &args[args.iter().position(|a| a == "--allowedTools").unwrap() + 1];
        assert!(tools.ends_with(",mcp__fetch,mcp__docs,mcp__github"), "{tools}");
        assert_eq!(args[args.iter().position(|a| a == "--disallowedTools").unwrap() + 1], "mcp__slack");
        let config = &args[args.iter().position(|a| a == "--mcp-config").unwrap() + 1];
        assert!(config.ends_with(MCP_FILE));

        let json: serde_json::Value = serde_json::from_str(&claude_mcp_json(&opts.mcp.servers)).unwrap();
        assert_eq!(json["mcpServers"]["fetch"]["type"], "stdio");
        assert_eq!(json["mcpServers"]["fetch"]["args"][0], "mcp-server-fetch");
        assert_eq!(json["mcpServers"]["docs"]["type"], "http");
        assert_eq!(json["mcpServers"]["docs"]["headers"]["Authorization"], "Bearer k");

        // 没有 MCP 时参数和以前一样
        let bare = build_args(CLAUDE, "/w", None, &RunOpts::default()).unwrap();
        assert!(!bare.contains(&"--mcp-config".to_string()) && !bare.contains(&"--disallowedTools".to_string()));
    }

    #[test]
    fn codex_的_mcp_用_c_传_值用单引号字面量() {
        let req = mcp(r#"{"servers":[{"name":"fetch","command":"uvx","args":["mcp-server-fetch","--x y"],"env":{"TOKEN":"a b"}},{"name":"docs","url":"https://x.dev/mcp","headers":{"X-Key":"k"}},{"name":"old","type":"sse","url":"https://x.dev/sse"}],"block":["slack"]}"#);
        let opts = RunOpts::default().with_mcp(req).unwrap();
        let args = build_args(CODEX, "/w", Some("t-1"), &opts).unwrap();
        let sets: Vec<&String> = args.windows(2).filter(|w| w[0] == "-c").map(|w| &w[1]).collect();
        for want in [
            "mcp_servers.fetch.command='uvx'",
            "mcp_servers.fetch.args=['mcp-server-fetch','--x y']",
            "mcp_servers.fetch.env={TOKEN='a b'}",
            "mcp_servers.docs.url='https://x.dev/mcp'",
            "mcp_servers.docs.http_headers={X-Key='k'}",
            "mcp_servers.slack.enabled=false",
        ] {
            assert!(sets.iter().any(|s| *s == want), "缺 {want}：{sets:?}");
        }
        assert!(!sets.iter().any(|s| s.contains("mcp_servers.old")), "codex 不认 sse，跳过");
        assert!(args.iter().position(|a| a == "mcp_servers.fetch.command='uvx'").unwrap() < args.iter().position(|a| a == "resume").unwrap());

        let quoted = RunOpts::default().with_mcp(mcp(r#"{"servers":[{"name":"q","command":"a'b"}]}"#)).unwrap();
        assert!(build_args(CODEX, "/w", None, &quoted).is_err(), "codex 带引号的报错");
        assert!(build_args(CLAUDE, "/w", None, &quoted).is_ok(), "claude 走 JSON 文件，引号没关系");
    }

    #[test]
    fn 删除_mcp_用_cli_自带的命令_名字要干净() {
        assert_eq!(mcp_remove_args(CLAUDE, "github").unwrap(), ["mcp", "remove", "github", "-s", "user"]);
        assert_eq!(mcp_remove_args(CODEX, "context7").unwrap(), ["mcp", "remove", "context7"]);
        assert!(mcp_remove_args(CLAUDE, "a b").is_err());
        assert!(mcp_remove_args(CLAUDE, "x;rm -rf").is_err());
        assert!(mcp_remove_args("gemini", "x").is_err());
    }

    #[test]
    fn mcp_配置不合法就拒绝() {
        let bad = |json: &str| RunOpts::default().with_mcp(mcp(json)).is_err();
        assert!(bad(r#"{"servers":[{"name":"a b","command":"x"}]}"#), "名字带空格");
        assert!(bad(r#"{"servers":[{"name":"a","command":"x","url":"https://y"}]}"#), "两个都写");
        assert!(bad(r#"{"servers":[{"name":"a"}]}"#), "两个都没写");
        assert!(bad(r#"{"servers":[{"name":"a","url":"file:///etc"}]}"#), "不是 http");
        assert!(bad(r#"{"servers":[{"name":"a","command":"x","args":["a\nb"]}]}"#), "换行");
        assert!(bad(r#"{"servers":[{"name":"a","command":"x","env":{"A B":"1"}}]}"#), "环境变量名");
        assert!(bad(r#"{"allow":["mcp__x;rm"]}"#));
        assert!(!bad(r#"{"servers":[{"name":"ok-1","command":"npx","args":["-y","@scope/pkg"]}]}"#));
    }

    #[test]
    fn 读_cli_自己配的_mcp_服务器() {
        let toml = "model = \"x\"\n[mcp_servers.context7]\ncommand = \"/usr/bin/npx\"\nargs = [\"-y\"]\n[mcp_servers.context7.env]\nKEY = \"secret\"\n[mcp_servers.\"figma\"]\nurl = \"https://mcp.figma.com/mcp?t=1\"\nenabled = false\n[other]\ncommand = \"no\"\n";
        let list = codex_mcp_list(toml);
        assert_eq!(list.len(), 2, "{list:?}");
        assert_eq!((list[0].name.as_str(), list[0].detail.as_str(), list[0].disabled), ("context7", "npx", false));
        assert_eq!((list[1].name.as_str(), list[1].detail.as_str(), list[1].disabled), ("figma", "mcp.figma.com", true));

        let home = std::env::temp_dir().join(format!("luobo-mcp-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        std::fs::create_dir_all(&home).unwrap();
        std::fs::write(home.join(".claude.json"), r#"{"mcpServers":{"github":{"type":"http","url":"https://api.githubcopilot.com/mcp/"},"fs":{"command":"npx","args":["secret"]},"bad name":{}}}"#).unwrap();
        let claude = mcp_for(CLAUDE, Some(home.clone()));
        let names: Vec<_> = claude.iter().map(|m| (m.name.as_str(), m.detail.as_str())).collect();
        assert_eq!(names, [("fs", "npx"), ("github", "api.githubcopilot.com")]);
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
