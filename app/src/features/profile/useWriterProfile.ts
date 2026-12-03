import { useCallback, useRef, useState } from 'react';
import type { ToastTone } from '../../components/ui/ToastStack';
import { errorMessage } from '../../core/errors';
import { resolveChatEndpoint, ossChatCompletion } from '../../ai/chatCompletion';
import {
  buildLearnSystemPrompt,
  buildLearnUserContent,
  clearLearningBaseline,
  collectEditEvidence,
  loadLearningBaseline,
  loadProfile,
  parseLearnResult,
  saveProfileContent,
  type EditEvidence,
  type WriterProfileState,
} from '../../profile/writerProfile';

interface UseWriterProfileOptions {
  apiKey: string;
  apiBaseUrl: string;
  apiModel: string;
  notify: (tone: ToastTone, title: string, message?: string) => void;
}

export function useWriterProfile({ apiKey, apiBaseUrl, apiModel, notify }: UseWriterProfileOptions) {
  const [profile, setProfile] = useState<WriterProfileState>(() => loadProfile());
  const [learning, setLearning] = useState(false);
  const learningRef = useRef(false);

  const refresh = useCallback(() => setProfile(loadProfile()), []);

  const learn = async (evidence: { edits?: EditEvidence; statement?: string; context?: string }, reason: string, quiet = false) => {
    if (!apiKey.trim() || learningRef.current) return false;
    learningRef.current = true;
    setLearning(true);
    try {
      const raw = await ossChatCompletion({
        endpoint: resolveChatEndpoint(apiBaseUrl.trim() || 'https://api.openai.com/v1'),
        apiKey: apiKey.trim(),
        model: apiModel.trim() || 'gpt-4o',
        systemPrompt: buildLearnSystemPrompt(),
        userContent: buildLearnUserContent(loadProfile().content, evidence),
        temperature: 0.2,
      });
      const result = parseLearnResult(raw);
      if (!result.changed) {
        if (!quiet) notify('info', '写作档案没有变化', '这次没有发现需要记住的新偏好。');
        return false;
      }
      setProfile(saveProfileContent(result.profile, reason));
      notify('success', '写作档案更新了', `${result.learned.join('\n') || '已更新偏好。'}\n不对的话，可以在「AI 助手 → 我的写作档案」里修改或恢复。`);
      return true;
    } catch (error) {
      if (!quiet) notify('error', '写作档案更新失败', errorMessage(error, '请稍后重试。'));
      console.warn('写作档案学习失败：', error);
      return false;
    } finally {
      learningRef.current = false;
      setLearning(false);
    }
  };

  /** 作者明确说出的偏好，例如“以后别用‘赋能’” */
  const remember = async (statement: string, context?: string) => {
    if (!apiKey.trim()) {
      notify('info', '需要配置 API Key', '整理偏好要用到你的个人 API；也可以直接在写作档案里手动添加。');
      return false;
    }
    return learn({ statement, context }, '你告诉它的偏好');
  };

  /**
   * 复制到公众号（发布）时调用：如果正文来自一次采用的 AI 结果，
   * 比较 AI 版本和作者最终版本，从作者的修改里学习。每个 AI 结果只学一次，在后台进行。
   */
  const learnFromEdits = (finalMarkdown: string) => {
    const baseline = loadLearningBaseline();
    if (!baseline) return;
    clearLearningBaseline();
    if (!loadProfile().autoLearn || !apiKey.trim()) return;
    const edits = collectEditEvidence(baseline.text, finalMarkdown);
    if (!edits) return;
    void learn({ edits, context: `这些修改发生在作者采用「${baseline.label}」的结果之后、发布之前。` }, `从你对「${baseline.label}」结果的修改中学习`, true);
  };

  return { profile, refresh, learning, remember, learnFromEdits };
}
