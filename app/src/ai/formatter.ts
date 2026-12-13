import { FORMAT_PROMPT } from './formatPrompt';
import { buildFormatPreferencePrompt, type FormatPreferences } from './formatPreferences';
import { resolveChatEndpoint, ossChatCompletion } from './chatCompletion';
import { profilePromptSection } from '../profile/writerProfile';

export const getAITypesetMarkdown = async (
  apiKey: string,
  markdown: string,
  baseUrl?: string,
  model?: string,
  preferences?: FormatPreferences,
  customNote?: string,
) => {
  if (!apiKey) {
    throw new Error('需要先配置 API Key 才能使用 AI 自动排版。');
  }

  // 流式请求，避免长文触发中转服务 524 超时
  return await ossChatCompletion({
    endpoint: resolveChatEndpoint(baseUrl || 'https://api.openai.com/v1'),
    apiKey,
    model: model || 'gpt-4o',
    systemPrompt: [FORMAT_PROMPT + buildFormatPreferencePrompt(preferences, customNote), profilePromptSection()].filter(Boolean).join('\n\n'),
    userContent: markdown,
    temperature: 0.7,
  });
};

/**
 * 交给 Agent（Claude Code / Codex）排版：同一套萝卜排版规则和「AI 排版偏好」，
 * 只是不让它「只返回 Markdown」，而是直接改 article.md——改完在编辑器里逐处审阅，预览就是排版后的样子。
 */
export function buildAgentTypesetPrompt(preferences?: FormatPreferences, customNote?: string): string {
  const rules = FORMAT_PROMPT.split('六、输出要求')[0].trim();
  return [
    '给 article.md 排版：按下面萝卜的排版规则加上结构（标题、加粗、引用、分割线、卡片等），原文的字一句都不要改、不要删。',
    '直接改 article.md；改完用两三句话说明加了哪些结构，不要把全文贴进回复。',
    '',
    rules,
    buildFormatPreferencePrompt(preferences, customNote).trim(),
  ].filter((part, index) => index === 2 || part).join('\n\n').replace(/\n{3,}/g, '\n\n');
}
