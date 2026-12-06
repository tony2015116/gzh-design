/** 命令面板里的一条命令，以及搜索过滤 */
export interface Command {
  id: string;
  label: string;
  /** 分组名，比如「操作」「方案」「主题色」 */
  group: string;
  /** 右侧显示的快捷键 */
  hint?: string;
  /** 额外的搜索词（拼音首字母、英文名等） */
  keywords?: string;
  disabled?: boolean;
  run: () => void;
}

/** 按空格分词，每个词都要在标签、分组或关键词里出现；标签开头匹配的排前面 */
export function filterCommands(commands: Command[], query: string): Command[] {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return commands;
  return commands
    .filter((command) => {
      const haystack = `${command.label} ${command.group} ${command.keywords ?? ''}`.toLowerCase();
      return terms.every((term) => haystack.includes(term));
    })
    .map((command, index) => ({ command, index, starts: command.label.toLowerCase().startsWith(terms[0]) }))
    .sort((a, b) => Number(b.starts) - Number(a.starts) || a.index - b.index)
    .map(({ command }) => command);
}

