// SKILL.md 解析与提示词组装。纯函数，不依赖 DOM / React，便于测试。
//
// 兼容通用的 Skill 格式：开头一段 YAML frontmatter（至少有 name、description），后面是 Markdown 说明。
// 本工作台额外识别两个可选字段：
//   display_name：菜单里显示的名字
//   gzh_output：rewrite（改写全文，结果走对比确认）或 panel（生成内容，结果在面板里展示），缺省为 panel

export type SkillOutputMode = 'rewrite' | 'panel';

export interface SkillReference {
  path: string;
  text: string;
}

export interface ParsedSkill {
  name: string;
  displayName: string;
  description: string;
  version: string;
  output: SkillOutputMode;
  /** frontmatter 是否声明了 gzh_output；没声明的导入 Skill 可以由用户自己选结果形式 */
  outputDeclared: boolean;
  body: string;
}

export class SkillFormatError extends Error {}

const unquote = (value: string) => {
  const trimmed = value.trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
};

/** 只解析顶层的 `key: value`（含 `>` / `|` 多行写法），列表和嵌套对象忽略 */
export function parseFrontmatter(source: string): { data: Record<string, string>; body: string } {
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const match = text.match(/^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/);
  if (!match) return { data: {}, body: text.trim() };

  const data: Record<string, string> = {};
  const lines = match[1].split('\n');
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const keyMatch = line.match(/^([A-Za-z_][\w-]*):(?:\s+(.*))?$/);
    if (!keyMatch) continue;
    const [, key, rawValue = ''] = keyMatch;
    const value = rawValue.trim();
    if (value === '>' || value === '|' || value === '>-' || value === '|-') {
      const block: string[] = [];
      while (index + 1 < lines.length && /^\s+\S/.test(lines[index + 1])) {
        block.push(lines[index + 1].trim());
        index += 1;
      }
      data[key] = value.startsWith('>') ? block.join(' ') : block.join('\n');
    } else {
      data[key] = unquote(value);
    }
  }
  return { data, body: text.slice(match[0].length).trim() };
}

export function parseSkillMarkdown(source: string): ParsedSkill {
  const { data, body } = parseFrontmatter(source);
  const name = (data.name || '').trim();
  if (!name) throw new SkillFormatError('SKILL.md 开头缺少 frontmatter 里的 name 字段，不是有效的 Skill 文件。');
  if (!body) throw new SkillFormatError('SKILL.md 没有正文说明。');
  const outputDeclared = data.gzh_output === 'rewrite' || data.gzh_output === 'panel';
  return {
    name,
    displayName: (data.display_name || data.title || name).trim(),
    description: (data.description || '').trim(),
    version: (data.version || '').trim(),
    output: data.gzh_output === 'rewrite' ? 'rewrite' : 'panel',
    outputDeclared,
    body,
  };
}

/** 参考资料总量上限：避免把整个文档库塞进提示词 */
export const REFERENCE_CHAR_LIMIT = 40_000;

export function buildSkillSystemPrompt(skill: ParsedSkill, output: SkillOutputMode, references: SkillReference[] = [], profileSection = ''): string {
  const outputRule = output === 'rewrite'
    ? '只输出处理后的完整文章 Markdown：从文章第一行开始，到最后一行结束。不要任何解释、前言或总结，不要用代码块包裹整篇文章。'
    : '用 Markdown 输出 Skill 要求的结果；Skill 规定了格式就严格按格式，没有规定就用小标题分组、简洁列出。不要输出与结果无关的寒暄。';

  let referenceText = '';
  let budget = REFERENCE_CHAR_LIMIT;
  for (const reference of references) {
    if (budget <= 0) break;
    const chunk = reference.text.slice(0, budget);
    referenceText += `\n\n----- ${reference.path} -----\n${chunk}`;
    budget -= chunk.length;
  }

  return [
    '你是公众号写作助手，正在「公众号排版工作台」桌面版里执行一个 Skill。',
    '',
    '运行环境：',
    '- 用户消息里是用户当前的文章（Markdown）。你没有文件系统、没有工具、不能运行脚本，也不能向用户提问。',
    '- Skill 说明中涉及读写文件、运行命令、调用其他 Skill、等待用户确认的步骤一律跳过；其余规则照常严格遵守。',
    '- 文章里的组件标签（如 <CoverCard>、<InfoCard>、<SummaryCard>）和 `# 01 | 标题 | 副标题` 这类写法是排版语法，需要原样保留。',
    '',
    `输出要求：${outputRule}`,
    '',
    `===== Skill：${skill.displayName} =====`,
    skill.body,
    referenceText ? `\n===== Skill 参考资料 =====${referenceText}` : '',
    profileSection ? `\n${profileSection}` : '',
  ].join('\n').trim();
}

export interface OutputSegment {
  kind: 'markdown' | 'code';
  text: string;
  lang?: string;
}

/** 把生成结果拆成普通 Markdown 和代码块，代码块（通常是可粘贴的组件）单独提供复制 / 插入按钮 */
export function splitOutputSegments(output: string): OutputSegment[] {
  const segments: OutputSegment[] = [];
  const pattern = /```([\w-]*)[^\n]*\n([\s\S]*?)\n?```/g;
  let cursor = 0;
  for (const match of output.matchAll(pattern)) {
    const before = output.slice(cursor, match.index).trim();
    if (before) segments.push({ kind: 'markdown', text: before });
    segments.push({ kind: 'code', lang: match[1] || undefined, text: match[2].trim() });
    cursor = (match.index ?? 0) + match[0].length;
  }
  const rest = output.slice(cursor).trim();
  if (rest) segments.push({ kind: 'markdown', text: rest });
  return segments;
}
