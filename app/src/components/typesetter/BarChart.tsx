import React from 'react';
import { DEFAULT_THEME } from '../../core/theme';
import type { Theme } from '../../core/theme';
import { DEFAULT_LAYOUT_STYLE } from '../../core/style';
import type { LayoutStyle } from '../../core/style';
import { getLayoutTone } from './layoutTone';

export interface BarChartItem {
  label: string;
  /** 原样显示的数值文字，如 58.4% */
  display: string;
  value: number;
}

interface BarChartProps {
  title?: string;
  note?: string;
  items: BarChartItem[];
  /** 数值都带 % 时按真实百分比画，否则按最大值等比 */
  percent: boolean;
  theme?: Theme;
  layoutStyle?: LayoutStyle;
}

/** 纯 HTML 条形图：最大的一条用强调色，其余用正文色和灰色，粘贴到公众号不需要图片。 */
export const BarChart: React.FC<BarChartProps> = ({ title, note, items, percent, theme = DEFAULT_THEME, layoutStyle = DEFAULT_LAYOUT_STYLE }) => {
  const tone = getLayoutTone(layoutStyle, theme);
  const isDark = layoutStyle.id === 'dark';
  const track = isDark ? '#334155' : layoutStyle.id === 'swiss' ? '#ECEAE2' : '#EEF0F2';
  const max = Math.max(...items.map((item) => item.value), 0) || 1;
  const top = items.findIndex((item) => item.value === max);
  const width = (value: number) => Math.max(2, Math.min(100, percent ? value : (value / max) * 100));
  const ruled = tone.radius === '0';
  const mono = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

  return (
    <section style={{
      margin: '24px 0 26px',
      padding: ruled ? '14px 0' : '16px',
      borderTop: `1px solid ${tone.line}`,
      borderBottom: `1px solid ${tone.line}`,
      ...(ruled ? {} : { border: `1px solid ${tone.line}`, borderRadius: tone.radius, background: isDark ? tone.surface : '#FFFFFF' }),
    }}>
      {(title || note) && (
        <table style={{ width: '100%', borderCollapse: 'collapse', border: 'none', marginBottom: '12px' }}>
          <tbody>
            <tr>
              <td style={{ padding: 0, border: 'none', fontSize: '13px', fontWeight: 700, color: tone.ink, letterSpacing: '0.04em' }}>{title ? <span dangerouslySetInnerHTML={{ __html: title }} /> : null}</td>
              <td style={{ padding: '0 0 0 8px', border: 'none', textAlign: 'right', whiteSpace: 'nowrap', fontFamily: mono, fontSize: '10px', color: tone.faint }}>{note ? <span dangerouslySetInnerHTML={{ __html: note }} /> : null}</td>
            </tr>
          </tbody>
        </table>
      )}
      {items.map((item, index) => {
        const highlight = index === top;
        // 暗黑风里正文色接近白色，次要条用灰色，免得比强调色还抢眼
        const second = isDark ? '#94A3B8' : tone.ink;
        const barColor = highlight ? theme.primary : index === top + 1 || (top > 0 && index === 0) ? second : tone.faint;
        return (
          <section key={index} style={{ marginBottom: index === items.length - 1 ? 0 : '10px' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', border: 'none', marginBottom: '4px' }}>
              <tbody>
                <tr>
                  <td style={{ padding: 0, border: 'none', fontSize: '12px', lineHeight: 1.5, color: highlight ? tone.ink : tone.muted, fontWeight: highlight ? 600 : 400 }}><span dangerouslySetInnerHTML={{ __html: item.label }} /></td>
                  <td style={{ padding: '0 0 0 8px', border: 'none', textAlign: 'right', whiteSpace: 'nowrap', fontFamily: mono, fontSize: '12px', fontWeight: highlight ? 700 : 400, color: highlight ? theme.primary : tone.muted }}>{item.display}</td>
                </tr>
              </tbody>
            </table>
            <section style={{ height: '7px', background: track, borderRadius: ruled ? 0 : '4px', overflow: 'hidden' }}>
              <section style={{ width: `${width(item.value)}%`, height: '7px', background: barColor, borderRadius: ruled ? 0 : '4px' }}>&#8203;</section>
            </section>
          </section>
        );
      })}
    </section>
  );
};
