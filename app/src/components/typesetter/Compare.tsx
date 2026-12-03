import React from 'react';
import { DEFAULT_THEME } from '../../core/theme';
import type { Theme } from '../../core/theme';
import { DEFAULT_LAYOUT_STYLE } from '../../core/style';
import type { LayoutStyle } from '../../core/style';
import { getLayoutTone } from './layoutTone';

interface CompareProps {
  left: string;
  right: string;
  rows: Array<[string, string]>;
  theme?: Theme;
  layoutStyle?: LayoutStyle;
}

/** 双栏对照（误区 / 真相、之前 / 之后）：用表格排两栏，公众号里不会塌。右栏是结论，用正文色和强调色。 */
export const Compare: React.FC<CompareProps> = ({ left, right, rows, theme = DEFAULT_THEME, layoutStyle = DEFAULT_LAYOUT_STYLE }) => {
  const tone = getLayoutTone(layoutStyle, theme);
  const ruled = tone.radius === '0';
  const mono = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  const head = { padding: '12px 10px 8px', border: 'none', fontFamily: mono, fontSize: '10.5px', fontWeight: 700, letterSpacing: '0.08em', verticalAlign: 'top' as const };
  const cell = { padding: '0 10px 10px', border: 'none', fontSize: '13px', lineHeight: 1.65, verticalAlign: 'top' as const, width: '50%' };
  const divider = `1px solid ${tone.line}`;
  return (
    <section style={{ margin: '18px 0 26px', ...(ruled ? {} : { border: divider, borderRadius: tone.radius, overflow: 'hidden' }) }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed', ...(ruled ? { borderTop: divider, borderBottom: divider } : { border: 'none' }) }}>
        <tbody>
          <tr>
            <td style={{ ...head, paddingLeft: ruled ? 0 : '12px', color: tone.faint, borderRight: divider }}><span dangerouslySetInnerHTML={{ __html: left }} /></td>
            <td style={{ ...head, paddingLeft: '12px', color: theme.primary }}><span dangerouslySetInnerHTML={{ __html: right }} /></td>
          </tr>
          {rows.map(([a, b], index) => (
            <tr key={index}>
              <td style={{ ...cell, paddingLeft: ruled ? 0 : '12px', color: tone.muted, borderRight: divider, paddingBottom: index === rows.length - 1 ? '12px' : '8px' }}><span>· </span><span dangerouslySetInnerHTML={{ __html: a }} /></td>
              <td style={{ ...cell, paddingLeft: '12px', color: tone.ink, fontWeight: 500, paddingBottom: index === rows.length - 1 ? '12px' : '8px' }}><span>· </span><span dangerouslySetInnerHTML={{ __html: b }} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
};
