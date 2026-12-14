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

/**
 * 「AI 一键排版」换成作者自己的 Skill 时附上的话：Skill 决定怎么排，
 * 但只能用萝卜认得的语法（同一套规则），再加上作者的排版偏好和补充要求。
 */
export function buildAgentTypesetExtra(preferences?: FormatPreferences, customNote?: string): string {
  const rules = FORMAT_PROMPT.split('六、输出要求')[0].trim();
  return [
    '这次的任务是「AI 一键排版」：给 article.md 排版，原文的字一句都不要改、不要删；直接改 article.md，改完用两三句话说明。',
    '排版只能用萝卜支持的语法，下面是萝卜的规则（和 Skill 的说法冲突时，以萝卜的语法为准，风格按 Skill）：',
    rules,
    buildFormatPreferencePrompt(preferences, customNote).trim(),
  ].filter(Boolean).join('\n\n');
}
