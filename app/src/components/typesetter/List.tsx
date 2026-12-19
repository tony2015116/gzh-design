import React from 'react';
import { DEFAULT_THEME } from '../../core/theme';
import type { Theme } from '../../core/theme';
import { DEFAULT_LAYOUT_STYLE } from '../../core/style';
import { SWISS } from './swissTone';
import type { LayoutStyle } from '../../core/style';
import type { ListLine } from '../../core/parser';

interface ListProps {
  /** 解析器给的是 ListLine[]；旧的 string[]（单层、从 1 编号）也照样认 */
  items: Array<string | ListLine>;
  ordered?: boolean;
  theme?: Theme;
  layoutStyle?: LayoutStyle;
}

/** 每深一层往右缩进的距离 */
const INDENT_PX = 20;

const normalizeLines = (items: Array<string | ListLine>, ordered: boolean): ListLine[] => items.map((item, index) => (
  typeof item === 'string' ? { html: item, depth: 0, ordered, index: index + 1 } : item
));

export const ListComponent: React.FC<ListProps> = ({ items: rawItems, ordered = false, theme = DEFAULT_THEME, layoutStyle = DEFAULT_LAYOUT_STYLE }) => {
  const items = normalizeLines(rawItems, ordered);
  const indent = (line: ListLine, base = 0) => `${base + line.depth * INDENT_PX}px`;
  // 悬挂缩进：符号放进定宽的格子，折行后的第二行和首行文字对齐，不会顶到符号下面。
  // 有序列表的格子按本列表最大编号的位数算，9 和 10 两项的文字也能对齐。宽度用 px（公众号会去掉 calc）
  const maxIndex = Math.max(1, ...items.filter((line) => line.ordered).map((line) => line.index));
  const markerWidth = (line: ListLine) => (line.ordered ? String(maxIndex).length * 9 + 14 : 22);
  const hang = (line: ListLine): React.CSSProperties => ({ paddingLeft: indent(line, markerWidth(line)), textIndent: `-${markerWidth(line)}px` });
  const markerBox = (line: ListLine): React.CSSProperties => ({ display: 'inline-block', width: `${markerWidth(line)}px`, textIndent: 0 });
  if (layoutStyle.id === 'swiss') {
    // 有序列表用等宽两位编号，无序列表用小方块
    return (
      <section style={{ marginBottom: 'var(--paragraph-spacing)' }}>
        {items.map((line, index) => (
          <p key={index} style={{ margin: '0 0 8px 0', paddingLeft: indent(line, 26), textIndent: '-26px', color: SWISS.ink, fontSize: 'var(--body-font-size)', lineHeight: 'var(--body-line-height)', textAlign: 'justify' }}>
            {line.ordered ? (
              <span style={{ display: 'inline-block', width: '26px', textIndent: 0, fontFamily: SWISS.mono, fontSize: '12px', fontWeight: 700, color: theme.primary }}>{String(line.index).padStart(2, '0')}</span>
            ) : (
              <span style={{ display: 'inline-block', width: '26px', textIndent: 0 }}><span style={{ display: 'inline-block', width: '6px', height: '6px', boxSizing: 'border-box', background: line.depth > 0 ? 'transparent' : SWISS.ink, border: line.depth > 0 ? `1px solid ${SWISS.ink}` : 'none', verticalAlign: 'middle' }}>&#8203;</span></span>
            )}
            <span dangerouslySetInnerHTML={{ __html: line.html }} />
          </p>
        ))}
      </section>
    );
  }

  if (layoutStyle.id === 'magazine') {
    return (
      <section style={{ marginBottom: 'var(--paragraph-spacing)', paddingLeft: '8px', fontFamily: 'var(--body-font-family)' }}>
        {items.map((line, index) => (
          <p key={index} style={{ margin: '0 0 8px 0', ...hang(line), color: '#374151', fontSize: 'var(--body-font-size)', lineHeight: 'var(--body-line-height)', textAlign: 'justify' }}>
            <span style={{ ...markerBox(line), color: theme.primary, fontWeight: line.ordered ? 'normal' : 'bold' }}>
              {line.ordered ? `${line.index}.` : (line.depth > 0 ? '·' : '—')}
            </span>
            <span dangerouslySetInnerHTML={{ __html: line.html }} />
          </p>
        ))}
      </section>
    );
  }

  if (layoutStyle.id === 'dark') {
    return (
      <section style={{ marginBottom: 'var(--paragraph-spacing)', paddingLeft: '8px' }}>
        {items.map((line, index) => (
          <p key={index} style={{ margin: '0 0 8px 0', ...hang(line), color: '#CBD5E1', fontSize: 'var(--body-font-size)', lineHeight: 'var(--body-line-height)', textAlign: 'justify' }}>
            <span style={{ ...markerBox(line), color: theme.secondary, fontWeight: 'bold' }}>
              {line.ordered ? `${line.index}.` : (line.depth > 0 ? '◦' : '•')}
            </span>
            <span dangerouslySetInnerHTML={{ __html: line.html }} />
          </p>
        ))}
      </section>
    );
  }

  const getBullet = () => {
    switch (layoutStyle.id) {
      case 'literary': return '-';
      case 'tech': return '>';
      case 'cute': return '✿';
      case 'classic': return '❖';
      case 'minimalist':
      default: return '•';
    }
  };

  const bullet = getBullet();

  return (
    <section style={{ marginBottom: 'var(--paragraph-spacing)', paddingLeft: layoutStyle.id === 'tech' ? '0' : '8px', fontFamily: 'var(--body-font-family)' }}>
      {items.map((line, index) => (
        <p key={index} style={{ margin: '0 0 8px 0', ...hang(line), color: '#4B5563', fontSize: 'var(--body-font-size)', lineHeight: 'var(--body-line-height)', textAlign: 'justify' }}>
          <span style={{ 
            ...markerBox(line),
            color: theme.primary, 
            fontWeight: 'bold',
            fontFamily: layoutStyle.id === 'tech' ? 'monospace' : 'inherit'
          }}>{line.ordered ? `${line.index}.` : (line.depth > 0 ? '◦' : bullet)}</span>
          <span dangerouslySetInnerHTML={{ __html: line.html }} />
        </p>
      ))}
    </section>
  );
};
