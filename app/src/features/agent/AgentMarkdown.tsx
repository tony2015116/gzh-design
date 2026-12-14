import MarkdownIt from 'markdown-it';

/**
 * Agent 回复按 Markdown 显示：标题、列表、加粗、代码、表格都分得清。
 * 不认 HTML（html:false），所以回复里的标签只会原样显示成文字，不会执行。
 */
const md = new MarkdownIt({ html: false, linkify: true, breaks: true, typographer: false });
const defaultLink = md.renderer.rules.link_open ?? ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));
md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
  tokens[idx].attrSet('target', '_blank');
  tokens[idx].attrSet('rel', 'noreferrer noopener');
  return defaultLink(tokens, idx, options, env, self);
};

function renderAgentMarkdown(text: string): string {
  return md.render(text);
}

export function AgentMarkdown({ text, live = false }: { text: string; live?: boolean }) {
  return <div className={`ag-say ag-md${live ? ' is-live' : ''}`} dangerouslySetInnerHTML={{ __html: renderAgentMarkdown(text) }} />;
}
