/**
 * 每轮写进 agent 工作目录的 CLAUDE.md / AGENTS.md：告诉 claude / codex 它在改什么、要守哪些规矩。
 * 语法说明直接用仓库里 skills/luobo-gzh-design 的那份，和网站渲染器保持一致，不另抄一份。
 */
import syntax from '../../../../skills/luobo-gzh-design/references/typesetting-syntax.md?raw';

export const AGENT_GUIDE = `# 你在帮作者改一篇公众号文章

- 文章就是这个目录里的 \`article.md\`。要改正文，就直接改这个文件并保存；作者那边的「萝卜排版」编辑器会在你结束后读回它。
- 只改 \`article.md\`。不要新建别的文件，不要改 CLAUDE.md / AGENTS.md。
- 作者只是问问题、要建议或要标题时，在回复里回答就行，不要动文件。
- 保留作者的观点、事实和数据，不要编造来源、引语或数字。
- 文章用的是「萝卜排版」的 Markdown 扩展语法（见下文）。改动时沿用文中已有的写法；没列出的写法渲染器不认识，不要用。
- 图片地址（包括很长的 data: 地址）原样保留，不要改写或删掉。
- 结束时用一两句话告诉作者你改了什么。

---

${syntax}
`;

/** 每轮附在提示词前面的一句上下文 */
export function withContext(prompt: string, title: string): string {
  const name = title.trim() ? `「${title.trim()}」` : '这篇文章';
  return `（我正在萝卜排版里编辑${name}，正文在当前目录的 article.md。）\n\n${prompt}`;
}
