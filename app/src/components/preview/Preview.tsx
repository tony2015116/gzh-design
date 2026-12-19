import React, { memo, useDeferredValue, useLayoutEffect, useMemo, useRef } from 'react';
import { useLocalImages } from '../../features/images/localImages';
import { parseMarkdownToJSON } from '../../core/parser';
import { Title } from '../typesetter/Title';
import { Subtitle } from '../typesetter/Subtitle';
import { Heading3 } from '../typesetter/Heading3';
import { Heading4 } from '../typesetter/Heading4';
import { Paragraph } from '../typesetter/Paragraph';
import { Quote } from '../typesetter/Quote';
import { Divider } from '../typesetter/Divider';
import { ImageComponent } from '../typesetter/Image';
import { ListComponent } from '../typesetter/List';
import { InfoCard } from '../typesetter/InfoCard';
import { SummaryCard } from '../typesetter/SummaryCard';
import { ScrollCard } from '../typesetter/ScrollCard';
import { LongImageCard } from '../typesetter/LongImageCard';
import { CodeBlock } from '../typesetter/CodeBlock';
import { TableComponent } from '../typesetter/Table';
import { CoverCard } from '../typesetter/CoverCard';
import { TocCard } from '../typesetter/TocCard';
import { AuthorCard } from '../typesetter/AuthorCard';
import { Footnotes } from '../typesetter/Footnotes';
import { BarChart } from '../typesetter/BarChart';
import { Compare } from '../typesetter/Compare';
import { HtmlBlock } from '../typesetter/HtmlBlock';
import { DEFAULT_THEME } from '../../core/theme';
import type { Theme } from '../../core/theme';
import { DEFAULT_LAYOUT_STYLE, DEFAULT_IMAGE_STYLE } from '../../core/style';
import type { LayoutStyle, ImageStyle } from '../../core/style';
import { DEFAULT_EMPHASIS_CONFIG } from '../../core/emphasis';
import type { EmphasisConfig } from '../../core/emphasis';
import { DEFAULT_TYPOGRAPHY_CONFIG, resolveTypographyFontStack } from '../../core/typography';
import type { TypographyConfig } from '../../core/typography';
import { DEFAULT_COMPONENT_STYLE_CONFIG } from '../../core/componentStyle';
import type { ComponentStyleConfig } from '../../core/componentStyle';
import type { BlockComponent } from '../../core/types';
import { PREVIEW_ERROR_ATTR, PREVIEW_PENDING_ATTR } from './previewSync';
import { ErrorBoundary } from '../ui/ErrorBoundary';
import { applyElementStyle, elementStyleKey, hasElementStyle, type ElementStyleConfig } from '../../core/elementStyle';

interface PreviewProps {
  markdown: string;
  theme?: Theme;
  layoutStyle?: LayoutStyle;
  imageStyle?: ImageStyle;
  emphasis?: EmphasisConfig;
  typography?: TypographyConfig;
  componentStyle?: ComponentStyleConfig;
  /** 复制与导出依赖默认 id 定位正文；额外渲染的预览（如 AI 结果确认）需换一个 id */
  elementId?: string;
  /** 外部链接转成文末注释（公众号里外链点不开） */
  linkFootnotes?: boolean;
  /**
   * 在每个块前放一个 <template data-line> 锚点，供编辑区与预览按源码行对齐滚动。
   * template 不渲染、不占位；复制时 toWechatCompatibleHtml 会把它整个去掉。
   * 只给工作台的主预览开，Skill 产物和 AI 结果预览不需要。
   */
  sourceAnchors?: boolean;
  /** 元素微调（「自己调」里的正文、标题、链接、表格等颜色细节），见 core/elementStyle.ts */
  elementStyle?: ElementStyleConfig;
}

const PreviewInner: React.FC<PreviewProps> = ({
  markdown,
  elementId = 'wechat-article-preview',
  theme = DEFAULT_THEME,
  layoutStyle = DEFAULT_LAYOUT_STYLE,
  imageStyle = DEFAULT_IMAGE_STYLE,
  emphasis = DEFAULT_EMPHASIS_CONFIG,
  typography = DEFAULT_TYPOGRAPHY_CONFIG,
  componentStyle = DEFAULT_COMPONENT_STYLE_CONFIG,
  linkFootnotes = false,
  sourceAnchors = false,
  elementStyle,
}) => {
  // 打字时先响应输入框，长文解析放到低优先级渲染里，避免每次按键都卡住主线程
  const deferredMarkdown = useDeferredValue(markdown);
  // 本机 images/ 里的图换成 blob: 地址再渲染（桌面版；正文本身不变）
  const renderable = useLocalImages(deferredMarkdown);
  const components = useMemo(
    () => parseMarkdownToJSON(renderable, theme, layoutStyle, emphasis, { linkFootnotes }),
    [renderable, theme, layoutStyle, emphasis, linkFootnotes],
  );
  const previewRef = useRef<HTMLDivElement>(null);
  const styled = hasElementStyle(elementStyle);
  // 改了元素微调就整篇重建，免得清掉的设置还留在 DOM 上；之后每次渲染都重新写一遍
  const styleKey = elementStyleKey(elementStyle);
  useLayoutEffect(() => {
    if (styled && previewRef.current && elementStyle) applyElementStyle(previewRef.current, elementStyle);
  });

  const renderComponent = (comp: BlockComponent) => {
    switch (comp.type) {
      case 'title':
        return <Title key={comp.id} content={comp.content} num={comp.metadata?.num} sub={comp.metadata?.sub} theme={theme} layoutStyle={layoutStyle} />;
      case 'subtitle':
        return <Subtitle key={comp.id} content={comp.content} step={comp.metadata?.step} theme={theme} layoutStyle={layoutStyle} />;
      case 'heading3':
        return <Heading3 key={comp.id} content={comp.content} label={comp.metadata?.label} theme={theme} layoutStyle={layoutStyle} />;
      case 'heading4':
        return <Heading4 key={comp.id} content={comp.content} level={comp.metadata?.level} theme={theme} layoutStyle={layoutStyle} />;
      case 'paragraph':
        return <Paragraph key={comp.id} content={comp.content} theme={theme} layoutStyle={layoutStyle} />;
      case 'quote':
        return <Quote key={comp.id} content={comp.content} theme={theme} layoutStyle={layoutStyle} componentStyle={componentStyle} />;
      case 'divider':
        return <Divider key={comp.id} theme={theme} layoutStyle={layoutStyle} />;
      case 'image':
        return <ImageComponent key={comp.id} src={comp.content} alt={comp.metadata?.alt} images={comp.metadata?.images} theme={theme} layoutStyle={layoutStyle} imageStyle={imageStyle} componentStyle={componentStyle} />;
      case 'list':
        try {
          const items = JSON.parse(comp.content);
          return <ListComponent key={comp.id} items={items} ordered={comp.metadata?.ordered} theme={theme} layoutStyle={layoutStyle} />;
        } catch {
          return null;
        }
      case 'info_card':
        return <InfoCard key={comp.id} title={comp.metadata?.title} content={comp.content} theme={theme} layoutStyle={layoutStyle} componentStyle={componentStyle} />;
      case 'summary_card':
        return <SummaryCard key={comp.id} title={comp.metadata?.title} content={comp.content} items={comp.metadata?.items} theme={theme} layoutStyle={layoutStyle} componentStyle={componentStyle} />;
      case 'scroll_card':
        return <ScrollCard key={comp.id} title={comp.metadata?.title} height={comp.metadata?.height} copyMode={comp.metadata?.copyMode} hint={comp.metadata?.hint} content={comp.content} theme={theme} layoutStyle={layoutStyle} componentStyle={componentStyle} />;
      case 'long_image_card':
        return <LongImageCard key={comp.id} title={comp.metadata?.title} height={comp.metadata?.height} copyMode={comp.metadata?.copyMode} hint={comp.metadata?.hint} images={comp.metadata?.images} theme={theme} layoutStyle={layoutStyle} componentStyle={componentStyle} />;
      case 'code_block':
        return <CodeBlock key={comp.id} content={comp.content as string} language={comp.metadata?.language} theme={theme} layoutStyle={layoutStyle} componentStyle={componentStyle} />;
      case 'table':
        return <TableComponent key={comp.id} headers={comp.metadata?.headers} aligns={comp.metadata?.aligns} rows={comp.content as string[][]} theme={theme} layoutStyle={layoutStyle} />;
      case 'bar_chart':
        return <BarChart key={comp.id} title={comp.metadata?.title} note={comp.metadata?.note} items={comp.metadata?.items || []} percent={Boolean(comp.metadata?.percent)} theme={theme} layoutStyle={layoutStyle} />;
      case 'compare':
        return <Compare key={comp.id} left={comp.metadata?.left} right={comp.metadata?.right} rows={comp.metadata?.rows || []} theme={theme} layoutStyle={layoutStyle} />;
      case 'cover_card':
        return <CoverCard key={comp.id} title={comp.metadata?.title} subtitle={comp.metadata?.subtitle} kicker={comp.metadata?.kicker} date={comp.metadata?.date} column={comp.metadata?.column} readMinutes={comp.metadata?.readMinutes} content={comp.content} theme={theme} layoutStyle={layoutStyle} componentStyle={componentStyle} />;
      case 'toc_card':
        return <TocCard key={comp.id} title={comp.metadata?.title} items={comp.metadata?.items || []} theme={theme} layoutStyle={layoutStyle} componentStyle={componentStyle} />;
      case 'author_card':
        return <AuthorCard key={comp.id} name={comp.metadata?.name} avatar={comp.metadata?.avatar} content={comp.content} cta={comp.metadata?.cta} theme={theme} layoutStyle={layoutStyle} componentStyle={componentStyle} />;
      case 'html':
        return <HtmlBlock key={comp.id} content={comp.content} />;
      case 'footnotes':
        return <Footnotes key={comp.id} items={comp.content} theme={theme} layoutStyle={layoutStyle} />;
      default:
        return null;
    }
  };

  const isDark = layoutStyle.id === 'dark';
  const resolvedFontFamily = resolveTypographyFontStack(typography.fontFamilyId, layoutStyle.id);
  const paper = elementStyle?.paper ?? (isDark ? '#0F172A' : '#ffffff');
  const typographyVariables = {
    // 纸色：需要「挖空」边框的装饰（如古典引用的『』角标）用它当底色，换纸色、深色版式时不会露出白块
    '--paper': paper,
    '--body-font-size': `${typography.bodySize}px`,
    '--body-line-height': typography.lineHeight,
    '--paragraph-spacing': `${typography.paragraphSpacing}px`,
    '--body-font-family': resolvedFontFamily,
    ...(typography.headingWeight !== 'follow-layout'
      ? { '--heading-font-weight': typography.headingWeight }
      : {}),
  } as React.CSSProperties;

  return (
    <div 
      ref={previewRef}
      id={elementId}
      {...(deferredMarkdown !== markdown ? { [PREVIEW_PENDING_ATTR]: '' } : {})}
      style={{
        maxWidth: '677px',
        margin: '0 auto',
        background: paper,
        fontFamily: resolvedFontFamily,
        color: elementStyle?.bodyColor ?? (isDark ? '#CBD5E1' : '#374151'),
        lineHeight: 1.75,
        letterSpacing: '0.5px',
        overflowX: 'hidden',
        padding: `24px ${typography.contentPaddingX}px`,
        minHeight: '100%',
        ...typographyVariables,
      }}
    >
      <React.Fragment key={styleKey}>
        {sourceAnchors || styled
          ? components.map((comp) => (
            <React.Fragment key={comp.id}>
              <template data-el={comp.type} {...(sourceAnchors && comp.line !== undefined ? { 'data-line': comp.line } : {})} />
              {renderComponent(comp)}
            </React.Fragment>
          ))
          : components.map(renderComponent)}
      </React.Fragment>
    </div>
  );
};

const PreviewWithBoundary: React.FC<PreviewProps> = (props) => (
  <ErrorBoundary
    // memo 保证只有参数变了才会走到这里；参数一变（正文、样式改了）就再试一次
    resetKey={props}
    onError={(error) => console.error('[预览渲染出错]', error)}
    fallback={(error) => (
      <div {...{ [PREVIEW_ERROR_ATTR]: '' }} style={{ maxWidth: '677px', margin: '0 auto', padding: '24px', color: '#991B1B', background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: '12px', fontSize: '14px', lineHeight: 1.7 }}>
        <strong>这部分预览没能渲染出来</strong>
        <div style={{ marginTop: '6px', color: '#7F1D1D' }}>正文没有丢，编辑区照常可用。改一下最近编辑的内容（常见是自定义组件的写法）就会自动重试。</div>
        <div style={{ marginTop: '6px', fontSize: '12px', color: '#B91C1C', wordBreak: 'break-all' }}>{error.message}</div>
      </div>
    )}
  >
    <PreviewInner {...props} />
  </ErrorBoundary>
);

// 工作台里与正文无关的状态（弹窗、提示、菜单）变化时不必重渲染整篇预览
export const Preview = memo(PreviewWithBoundary);
