/**
 * 每轮写进 agent 工作目录的东西：
 *   CLAUDE.md / AGENTS.md —— 它在改什么、要守哪些规矩、有哪些 Skill、文风怎么用；
 *   .claude/skills/<名字>/ —— 作者在「AI 助手」里装的 Skill（Claude Code 会自己发现，Codex 照 AGENTS.md 去读）；
 *   writer-profile.md —— 作者的文风，agent 可以往里加偏好，跑完读回来存进档案。
 * 语法说明直接用仓库里 skills/luobo-gzh-design 的那份，和网站渲染器保持一致，不另抄一份。
 */
import syntax from '../../../../skills/luobo-gzh-design/references/typesetting-syntax.md?raw';

import type { SkillOutputMode, SkillReference } from '../../skills/skillFormat';
import type { AgentFile } from './agentBridge';

export const PROFILE_FILE = 'writer-profile.md';

/** 交给 agent 的一个 Skill */
export interface AgentSkill {
  id: string;
  /** .claude/skills/ 下的目录名，也是 SKILL.md 里的 name */
  dir: string;
  displayName: string;
  description: string;
  output: SkillOutputMode;
  /** 从本机文件夹导入的：原文件夹（还没另存完整文件夹时从这里复制脚本） */
  sourceDir?: string;
}

/** 生成工作目录内容需要的 Skill 信息（来自 skills/registry 的 SkillEntry） */
export interface SkillSource {
  id: string;
  name: string;
  displayName: string;
  description: string;
  body: string;
  output: SkillOutputMode;
  references: SkillReference[];
  /** 来源：local:<文件夹> / GitHub 链接 / 空 */
  origin?: string;
}

/**
 * Claude Code 要求 Skill 的 name 只用小写字母、数字和连字符。
 * 作者起的名字可能是中文，这里换成合法的目录名，重名时加序号。
 */
export function skillDirName(name: string, used: Set<string>): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'skill';
  let dir = base;
  for (let n = 2; used.has(dir); n += 1) dir = `${base}-${n}`;
  used.add(dir);
  return dir;
}

/** 参考资料的相对路径：只留安全的片段，落在 Skill 自己的目录里 */
function safeReferencePath(path: string): string | null {
  const parts = path.split(/[\\/]+/).filter((part) => part && part !== '.' && part !== '..');
  return parts.length ? parts.join('/') : null;
}

const yamlString = (value: string) => JSON.stringify(value.replace(/\s+/g, ' ').trim());

export interface AgentExtras {
  files: AgentFile[];
  skills: AgentSkill[];
  profile: boolean;
}

/** 把作者的 Skill 和文风变成工作目录里的文件 */
export function buildExtras(sources: SkillSource[], profileContent: string | null): AgentExtras {
  const used = new Set<string>();
  const files: AgentFile[] = [];
  const skills: AgentSkill[] = [];
  for (const source of sources) {
    const dir = skillDirName(source.name || source.displayName, used);
    const description = `「${source.displayName}」${source.description}`.slice(0, 1000);
    files.push({
      path: `.claude/skills/${dir}/SKILL.md`,
      content: `---\nname: ${dir}\ndescription: ${yamlString(description)}\n---\n\n${source.body.trim()}\n`,
    });
    for (const reference of source.references) {
      const rel = safeReferencePath(reference.path);
      if (rel && rel !== 'SKILL.md') files.push({ path: `.claude/skills/${dir}/${rel}`, content: reference.text });
    }
    const sourceDir = source.origin?.startsWith('local:') ? source.origin.slice('local:'.length) : undefined;
    skills.push({ id: source.id, dir, displayName: source.displayName, description: source.description, output: source.output, ...(sourceDir ? { sourceDir } : {}) });
  }
  if (profileContent !== null) files.push({ path: PROFILE_FILE, content: profileContent });
  return { files, skills, profile: profileContent !== null };
}

function skillsSection(skills: AgentSkill[]): string {
  if (!skills.length) return '';
  const lines = skills.map((skill) => `- 「${skill.displayName}」—— \`.claude/skills/${skill.dir}/SKILL.md\`：${skill.description}`);
  return `
## 作者的 Skill

作者在萝卜里装了下面这些 Skill。作者点名要用哪个，就先读它的 SKILL.md，按说明做；同一个文件夹里的参考资料和脚本都可以用（能运行命令时就照 Skill 的说明运行脚本）。没点名时你也可以在合适的时候用。

${lines.join('\n')}
`;
}

function profileSection(on: boolean): string {
  if (!on) return '';
  return `
## 作者的文风

\`${PROFILE_FILE}\` 是作者长期的写作偏好。改写、续写、拟标题、出建议时都优先遵守；和事实、原意冲突时以事实为准，排版语法照常保留。

作者在对话里说出**长期**偏好时（比如「以后标题别用问句」「别再用‘赋能’」），把它整理成一条以 \`- \` 开头的规则，加到 ${PROFILE_FILE} 最合适的小节里，并告诉作者你记下了。一次性的要求不要写进档案；不要删改作者已有的规则，除非作者明确让你改。
`;
}

/** CLAUDE.md / AGENTS.md 的内容 */
export function buildGuide(extras: Pick<AgentExtras, 'skills' | 'profile'>): string {
  const editable = extras.profile ? `\`article.md\`（以及下面说的 \`${PROFILE_FILE}\`）` : '`article.md`';
  return `# 你在帮作者改一篇公众号文章

- 文章就是这个目录里的 \`article.md\`。要改正文，就直接改这个文件并保存；作者那边的「萝卜排版」编辑器会在你结束后读回它。
- 只改 ${editable}。不要改 CLAUDE.md / AGENTS.md 和 .claude/ 里的东西；运行 Skill 脚本需要的临时文件放进 \`tmp/\` 文件夹，别的地方不要新建文件。
- 作者只是问问题、要建议或要标题时，在回复里回答就行，不要动文件。
- 保留作者的观点、事实和数据，不要编造来源、引语或数字。
- 文章用的是「萝卜排版」的 Markdown 扩展语法（见文末）。改动时沿用文中已有的写法；没列出的写法渲染器不认识，不要用。
- 图片地址（包括很长的 data: 地址）原样保留，不要改写或删掉。
- 作者要你**画图、生成图片、配插图**时，不要自己生成图片文件，也不要把图片转成 Base64 写进正文，更不要用字符画代替。在 article.md 里要放图的位置插一个「萝卜代画」占位块，写清楚画什么：

  \`\`\`luobo-image
  说明：一句话图片说明（会成为图片的替代文字）
  尺寸：横图（也可以写 竖图、方图）
  要画的画面：主体、动作、场景、光线、构图、风格，写得越具体越好。
  \`\`\`

  你结束后，萝卜会用作者设置的生图模型把它画出来、传到作者的图床，再换成真正的图片。一个占位块就是一张图；在回复里告诉作者你放了几张、各画什么。作者说「把图画出来」「重新画」时，保留或调整正文里已有的占位块即可。
- 需要配图时也可以用网络上的现成图片，但只用允许转载的（比如维基共享资源、Unsplash、Pexels 上标明可自由使用的），不要用新闻图片、他人公众号或其他版权不明的图。图片地址要能直接打开（以 .jpg / .png / .webp 等结尾的原图链接，不要用网页链接）。用了哪张，在回复里写明来源和授权，作者那边会把它转存到自己的图床。
- 结束时用一两句话告诉作者你改了什么。
${skillsSection(extras.skills)}${profileSection(extras.profile)}
---

${syntax}
`;
}

/** 不带 Skill、不带档案时的说明（兼容旧调用） */
export const AGENT_GUIDE = buildGuide({ skills: [], profile: false });

/** 每轮附在提示词前面的一句上下文 */
export function withContext(prompt: string, title: string): string {
  const name = title.trim() ? `「${title.trim()}」` : '这篇文章';
  return `（我正在萝卜排版里编辑${name}，正文在当前目录的 article.md。）\n\n${prompt}`;
}

/** 点了某个 Skill 时发出去的话 */
/** 按顺序用几个 Skill：一个接一个，后一个在前一个的结果上继续 */
export function skillsPrompt(skills: AgentSkill[], extra: string): string {
  if (skills.length === 1) return skillPrompt(skills[0], extra);
  const note = extra.trim() ? `\n\n另外：${extra.trim()}` : '';
  const steps = skills.map((skill, index) => `${index + 1}. 「${skill.displayName}」—— .claude/skills/${skill.dir}/SKILL.md`).join('\n');
  return `请按顺序用下面 ${skills.length} 个 Skill 处理这篇文章，一个做完再做下一个，后一个在前一个的结果上继续：

${steps}

每一步先读那个 Skill 的 SKILL.md，按它的说明做；它的参考资料、脚本都在同一个文件夹里，需要就用。要改文章的步骤直接改 article.md（作者最后会在编辑器里逐处看改动、决定采用哪些）；产出报告、建议、标题之类的步骤，把结果写在回复里，不要动 article.md。全部做完后，按步骤分别用一两句话说明各做了什么。${note}`;
}

export function skillPrompt(skill: AgentSkill, extra: string): string {
  const note = extra.trim() ? `\n\n另外：${extra.trim()}` : '';
  return `请用 Skill「${skill.displayName}」处理这篇文章：先读 .claude/skills/${skill.dir}/SKILL.md，按它的说明做；它提到的参考资料、脚本都在同一个文件夹里，需要就用。按 Skill 的目的决定怎么交付：要改文章（润色、改写、精简、排版）就直接改 article.md，作者会先看改前改后的对比再决定采用；要产出别的东西（标题、摘要、检查报告）就写在回复里，不要动 article.md。完成后用一两句话说明你做了什么。${note}`;
}
