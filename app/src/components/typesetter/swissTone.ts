/**
 * 「瑞士报刊」版式的公用配色与字体：0 圆角、1px 墨线分隔、等宽小字做栏目标签。
 * 强调色取主题色（方案里配的是朱砂红）。只用 6 位色值和块级容器，保证粘贴到公众号不走样。
 */
export const SWISS = {
  ink: '#141414',
  muted: '#666560',
  rule: '#141414',
  subRule: '#DCDAD3',
  track: '#ECEAE2',
  paper: '#F6F4EE',
  mono: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  numeral: "Georgia, 'Times New Roman', serif",
} as const;

/** 等宽小字标签（栏目名、编号、图注） */
export const swissLabel = (color: string = SWISS.muted) => ({
  fontFamily: SWISS.mono,
  fontSize: '10px',
  letterSpacing: '0.12em',
  color,
  textTransform: 'uppercase' as const,
});
