import { useCallback, useState } from 'react';
import type { ToastTone } from '../../components/ui/ToastStack';
import { errorMessage } from '../../core/errors';
import { resolveChatEndpoint, ossChatCompletion } from '../../ai/chatCompletion';
import { analyzeAiRewriteOutput, type AiOutputAnalysis } from '../../ai/aiOutputCheck';
import { buildSkillSystemPrompt } from '../../skills/skillFormat';
import { listSkills, type SkillEntry } from '../../skills/registry';
import { profilePromptSection } from '../../profile/writerProfile';

export interface SkillPanelResult {
  entry: SkillEntry;
  output: string;
}

export interface SkillRewriteResult {
  original: string;
  analysis: AiOutputAnalysis;
  label: string;
}

interface UseSkillsOptions {
  markdown: string;
  apiKey: string;
  apiBaseUrl: string;
  apiModel: string;
  notify: (tone: ToastTone, title: string, message?: string) => void;
  onMissingApiKey: () => void;
  /** 改写类结果交给工作台已有的“改动对比 → 采用 / 放弃”确认流程 */
  onRewriteResult: (result: SkillRewriteResult) => void;
}

export function useSkills({ markdown, apiKey, apiBaseUrl, apiModel, notify, onMissingApiKey, onRewriteResult }: UseSkillsOptions) {
  const [skills, setSkills] = useState<SkillEntry[]>(() => listSkills());
  const [runningId, setRunningId] = useState<string | null>(null);
  const [panelResult, setPanelResult] = useState<SkillPanelResult | null>(null);

  const refresh = useCallback(() => setSkills(listSkills()), []);

  const runSkill = async (entry: SkillEntry) => {
    if (runningId) {
      notify('info', '还有 Skill 在运行', '请等当前的 Skill 完成后再试。');
      return;
    }
    if (!apiKey.trim()) {
      notify('info', '需要配置 API Key', 'Skill 使用你的个人 API 运行，请先在工作台设置中配置。');
      onMissingApiKey();
      return;
    }
    if (!markdown.trim()) {
      notify('info', '正文是空的', '先写入或导入文章，再运行 Skill。');
      return;
    }

    const original = markdown;
    setRunningId(entry.id);
    notify('info', `正在运行「${entry.skill.displayName}」`, '长文可能需要一分钟左右。');
    try {
      const output = await ossChatCompletion({
        endpoint: resolveChatEndpoint(apiBaseUrl.trim() || 'https://api.openai.com/v1'),
        apiKey: apiKey.trim(),
        model: apiModel.trim() || 'gpt-4o',
        systemPrompt: buildSkillSystemPrompt(entry.skill, entry.output, entry.references, profilePromptSection()),
        userContent: original,
        temperature: entry.output === 'rewrite' ? 0.6 : 0.8,
      });
      if (!output.trim()) throw new Error('模型返回了空内容。');
      if (entry.output === 'rewrite') {
        onRewriteResult({ original, analysis: analyzeAiRewriteOutput(original, output), label: entry.skill.displayName });
      } else {
        setPanelResult({ entry, output: output.trim() });
      }
    } catch (error) {
      console.error(`Skill ${entry.skill.name} 运行失败:`, error);
      notify('error', `「${entry.skill.displayName}」运行失败`, errorMessage(error, '请稍后重试。'));
    } finally {
      setRunningId(null);
    }
  };

  return {
    skills,
    refresh,
    runningId,
    runSkill,
    panelResult,
    closePanel: () => setPanelResult(null),
  };
}
