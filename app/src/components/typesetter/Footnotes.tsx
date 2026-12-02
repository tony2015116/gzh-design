import React from 'react';
import type { Theme } from '../../core/theme';
import type { LayoutStyle } from '../../core/style';
import { DEFAULT_LAYOUT_STYLE } from '../../core/style';
import type { FootnoteItem } from '../../core/parser';

interface FootnotesProps {
  items: FootnoteItem[];
  theme?: Theme;
  layoutStyle?: LayoutStyle;
}

/** 文末参考链接：公众号正文的外链点不开，所以把地址完整写出来，读者可以长按复制。 */
export const Footnotes: React.FC<FootnotesProps> = ({ items, theme, layoutStyle = DEFAULT_LAYOUT_STYLE }) => {
  const isDark = layoutStyle.id === 'dark';
  const primary = theme?.primary || '#059669';
  const muted = isDark ? '#94A3B8' : '#8C8C8C';
  const line = isDark ? '#334155' : '#EAEAEA';
  return (
    <section data-footnotes style={{ marginTop: '32px', paddingTop: '14px', borderTop: `1px solid ${line}` }}>
      <p style={{ margin: '0 0 8px', fontSize: '13px', fontWeight: 600, color: isDark ? '#CBD5E1' : '#595959', letterSpacing: '0.5px' }}>参考链接</p>
      {items.map((item, index) => (
        <p key={item.url} style={{ margin: '0 0 6px', fontSize: '12px', lineHeight: 1.7, color: muted, wordBreak: 'break-all' }}>
          <span style={{ color: primary, marginRight: '4px' }}>[{index + 1}]</span>
          {item.text && item.text !== item.url ? <span>{item.text}：</span> : null}
          <span>{item.url}</span>
        </p>
      ))}
    </section>
  );
};
