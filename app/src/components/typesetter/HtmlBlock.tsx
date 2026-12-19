import React from 'react';

interface HtmlBlockProps {
  /** 已经过 sanitizeArticleHtml 过滤的 HTML（见 core/parser.ts 的 html_block 分支） */
  content: string;
}

/** 正文里手写的原生 HTML 块：按正文字号、行距原样放出来 */
export const HtmlBlock: React.FC<HtmlBlockProps> = ({ content }) => (
  <section
    style={{
      marginBottom: 'var(--paragraph-spacing)',
      fontSize: 'var(--body-font-size)',
      lineHeight: 'var(--body-line-height)',
      fontFamily: 'var(--body-font-family)',
    }}
    dangerouslySetInnerHTML={{ __html: content }}
  />
);
