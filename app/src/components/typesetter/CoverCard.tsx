import React from 'react';
import { DEFAULT_THEME } from '../../core/theme';
import type { Theme } from '../../core/theme';
import { DEFAULT_LAYOUT_STYLE } from '../../core/style';
import type { LayoutStyle } from '../../core/style';
import { DEFAULT_COMPONENT_STYLE_CONFIG, getCardStyleOverrides } from '../../core/componentStyle';
import type { ComponentStyleConfig } from '../../core/componentStyle';
import { SWISS, swissLabel } from './swissTone';
import { adaptCardOverrides, getLayoutTone } from './layoutTone';

interface CoverCardProps {
  title?: string;
  subtitle?: string;
  kicker?: string;
  date?: string;
  content?: string;
  /** 栏目名（瑞士报刊刊头中间那格） */
  column?: string;
  /** 预计阅读分钟数，解析时按全文字数算 */
  readMinutes?: number;
  theme?: Theme;
  layoutStyle?: LayoutStyle;
  componentStyle?: ComponentStyleConfig;
}

/** 文章开篇封面：栏目标签 + 日期、主标题、副标题、导语 */
export const CoverCard: React.FC<CoverCardProps> = ({
  title,
  subtitle,
  kicker,
  date,
  content,
  column,
  readMinutes,
  theme = DEFAULT_THEME,
  layoutStyle = DEFAULT_LAYOUT_STYLE,
  componentStyle = DEFAULT_COMPONENT_STYLE_CONFIG,
}) => {
  const tone = getLayoutTone(layoutStyle, theme);
  const isDark = layoutStyle.id === 'dark';
  const centered = tone.align === 'center';
  const customStyle = adaptCardOverrides(getCardStyleOverrides(componentStyle, theme.primary), layoutStyle);

  if (layoutStyle.id === 'swiss') {
    // 报刊刊头：粗细两条墨线夹住期号 / 栏目 / 阅读时长，下面是大标题、导语和署名行
    const cell = { padding: '7px 0', border: 'none', ...swissLabel(), letterSpacing: '0.08em' };
    return (
      <section style={{ margin: '0 0 26px', ...customStyle }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', borderTop: `2px solid ${SWISS.rule}`, borderBottom: `1px solid ${SWISS.rule}`, marginBottom: '20px' }}>
          <tbody>
            <tr>
              <td style={{ ...cell, textAlign: 'left', color: SWISS.ink, fontWeight: 700 }}>{kicker ? <span dangerouslySetInnerHTML={{ __html: kicker }} /> : 'ISSUE'}</td>
              <td style={{ ...cell, textAlign: 'center', color: theme.primary, fontWeight: 700 }}>{column ? <span dangerouslySetInnerHTML={{ __html: column }} /> : null}</td>
              <td style={{ ...cell, textAlign: 'right' }}>{readMinutes ? `READ TIME ${readMinutes} MIN` : null}</td>
            </tr>
          </tbody>
        </table>
        {title && <h1 style={{ margin: '0 0 12px', fontSize: '23px', lineHeight: 1.32, fontWeight: 800, letterSpacing: '0.01em', color: SWISS.ink }} dangerouslySetInnerHTML={{ __html: title }} />}
        {subtitle && <p style={{ margin: 0, fontSize: '14px', lineHeight: 1.7, color: SWISS.muted, letterSpacing: '0.03em' }} dangerouslySetInnerHTML={{ __html: subtitle }} />}
        {(content || date) && (
          <table style={{ width: '100%', borderCollapse: 'collapse', border: 'none', borderTop: `1px solid ${SWISS.subRule}`, marginTop: '14px' }}>
            <tbody>
              <tr>
                <td style={{ padding: '9px 0 0', border: 'none', fontSize: '12px', color: SWISS.muted }}>{content ? <span dangerouslySetInnerHTML={{ __html: content }} /> : null}</td>
                <td style={{ padding: '9px 0 0', border: 'none', fontSize: '12px', color: SWISS.muted, textAlign: 'right', whiteSpace: 'nowrap' }}>{date ? <span dangerouslySetInnerHTML={{ __html: date }} /> : null}</td>
              </tr>
            </tbody>
          </table>
        )}
      </section>
    );
  }

  return (
    <section
      style={{
        margin: '0 0 32px',
        padding: '24px 22px 22px',
        background: isDark ? tone.surface : '#FFFFFF',
        border: `1px solid ${tone.line}`,
        borderTop: tone.serif ? `3px double ${theme.primary}` : `4px solid ${theme.primary}`,
        borderRadius: tone.radius,
        textAlign: tone.align,
        fontFamily: tone.fontFamily,
        ...customStyle,
      }}
    >
      {(kicker || date) && (
        <p style={{ margin: '0 0 18px', fontSize: '12px', lineHeight: 1.6, letterSpacing: '1px' }}>
          {kicker && (
            <span
              style={{
                display: 'inline-block',
                padding: '2px 10px',
                background: theme.primary,
                color: '#FFFFFF',
                fontWeight: 700,
                borderRadius: tone.radius === '0' ? '0' : '999px',
                fontFamily: tone.mono ? 'monospace' : 'inherit',
                verticalAlign: 'middle',
              }}
              dangerouslySetInnerHTML={{ __html: kicker }}
            />
          )}
          {date && (
            <span
              style={{ display: 'inline-block', marginLeft: kicker ? '10px' : '0', color: tone.faint, fontFamily: tone.mono ? 'monospace' : 'inherit', verticalAlign: 'middle' }}
              dangerouslySetInnerHTML={{ __html: date }}
            />
          )}
        </p>
      )}
      {title && (
        <p
          style={{ margin: '0 0 10px', fontSize: '24px', lineHeight: 1.35, fontWeight: 'var(--heading-font-weight, 800)', color: tone.ink, letterSpacing: '1px' }}
          dangerouslySetInnerHTML={{ __html: title }}
        />
      )}
      {subtitle && (
        <p style={{ margin: '0 0 16px', fontSize: '14px', lineHeight: 1.7, color: tone.muted }} dangerouslySetInnerHTML={{ __html: subtitle }} />
      )}
      <section
        style={{
          width: '36px',
          height: '3px',
          margin: centered ? '0 auto' : '0',
          background: theme.primary,
          borderRadius: '2px',
        }}
      />
      {content && (
        <p
          style={{ margin: '16px 0 0', fontSize: '14px', lineHeight: 1.85, color: tone.muted, textAlign: centered ? 'center' : 'justify' }}
          dangerouslySetInnerHTML={{ __html: content }}
        />
      )}
    </section>
  );
};
