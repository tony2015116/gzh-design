import { errorMessage } from '../core/errors';
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import {
  BookUser,
  ChevronDown,
  Copy,
  FolderOpen,
  ImageDown,
  ImagePlus,
  Monitor,
  Pencil,
  Plus,
  Puzzle,
  Send,
  Smartphone,
  Sparkles,
  Undo2,
  Wand2,
} from 'lucide-react';

import { getAITypesetMarkdown } from '../ai/formatter';
import {ApiConnectionTest} from '../components/ui/ApiConnectionTest';
import { WorkbenchShell } from '../components/workbench/WorkbenchShell';
import { ArticleImages } from '../features/images/ArticleImages';
import { ImportArticleModal, type PendingArticleImport } from '../components/ui/ImportArticleModal';
import { atomicDraftWrite, draftKeys } from '../services/draftScope';
import { UiSkinControl } from '../components/workbench/UiSkinControl';
import { analyzeAiTypesetOutput } from '../ai/aiOutputCheck';
import type { AiOutputAnalysis } from '../ai/aiOutputCheck';
import { AiResultReviewModal } from '../components/ui/AiResultReviewModal';
import { FormatPreferenceModal } from '../components/ui/FormatPreferenceModal';
import { normalizeFormatPreferences, sanitizeFormatCustomNote, type FormatPreferences } from '../ai/formatPreferences';
import { parseFormatRequest } from '../ai/formatRequestParser';
import {
  loadDraft,
  loadUndoSnapshot,
  saveDraft,
  saveUndoSnapshot,
  type UndoSnapshot,
} from '../services/draftStorage';
import { Preview } from '../components/preview/Preview';
import { waitForPreviewSettled } from '../components/preview/previewSync';
import { buildWechatCopyRoot, copyWechatArticle } from '../core/wechatExport';
import { CheatsheetModal } from '../components/ui/CheatsheetModal';
import { HeaderMenu } from '../components/ui/HeaderMenu';
import { useElementWidth, useSplitPane } from '../features/layout/splitPane';
import { PhoneFrame } from '../features/preview/PhoneFrame';
import { useArticleLibrary } from '../features/library/useArticleLibrary';
import { ArticleLibraryPanel } from '../features/library/ArticleLibraryPanel';
import { VersionHistoryModal } from '../features/library/VersionHistoryModal';
import type { Article, ArticleVersion } from '../features/library/libraryModel';
import { PublishCheck } from '../features/publish/PublishCheck';
import { blockingIssues, imageSources, runPublishChecks } from '../features/publish/publishChecks';
import { WechatDraftModal } from '../features/publish/WechatDraftModal';
import { WechatCredentialsForm } from '../features/publish/WechatCredentialsForm';
import { IllustrationJobPanel } from '../components/ui/IllustrationJobPanel';
import { IllustrationPlanModal } from '../components/ui/IllustrationPlanModal';
import { useIllustration } from '../features/illustration/useIllustration';
import { useSkills } from '../features/skills/useSkills';
import { useWriterProfile } from '../features/profile/useWriterProfile';
import { WriterProfileModal } from '../components/ui/WriterProfileModal';
import { ProfileFeedback } from '../components/ui/ProfileFeedback';
import { clearLearningBaseline, setLearningBaseline } from '../profile/writerProfile';
import { IMAGE_MODEL_KEY, loadImageModel } from '../services/aiImage';
import { GithubSettings, PicgoSettings } from '../components/ui/ImageHostSettings';
import { SkillCenterModal } from '../components/ui/SkillCenterModal';
import { SkillResultModal } from '../components/ui/SkillResultModal';
import { getSkillSource, importSkillFile, removeImportedSkill, saveSkillDraft, setImportedSkillOutput } from '../skills/registry';
import { markdownFileName } from '../features/library/libraryModel';
import { ImageExportPanel } from '../components/ui/ImageExportPanel';
import { ToastStack, type ToastItem, type ToastTone } from '../components/ui/ToastStack';
import { TypographyControl } from '../components/ui/TypographyControl';
import { ComponentStyleControl } from '../components/ui/ComponentStyleControl';
import { StyleSchemeControl } from '../components/ui/StyleSchemeControl';
import { Editor } from '../components/editor/Editor';
import { DEFAULT_IMAGE_STYLE, DEFAULT_LAYOUT_STYLE, IMAGE_STYLES, LAYOUT_STYLES } from '../core/style';
import type { ImageStyle, LayoutStyle } from '../core/style';
import { DEFAULT_EMPHASIS_CONFIG } from '../core/emphasis';
import type { EmphasisConfig } from '../core/emphasis';
import {
  DEFAULT_TYPOGRAPHY_CONFIG,
  createTypographyConfigForLayout,
} from '../core/typography';
import type { TypographyConfig } from '../core/typography';
import {
  DEFAULT_COMPONENT_STYLE_CONFIG,
} from '../core/componentStyle';
import type { ComponentStyleConfig } from '../core/componentStyle';
import {
  STYLE_SCHEMES,
  createCustomStyleScheme,
  duplicateAsCustomStyleScheme,
  findActiveStyleScheme,
  loadCustomStyleSchemes,
  parseImportedStyleSchemes,
  saveCustomStyleSchemes,
  serializeCustomStyleSchemes,
  styleSchemeMatchesSelection,
  updateCustomStyleScheme,
} from '../core/styleScheme';
import type { StyleScheme } from '../core/styleScheme';
import { DEFAULT_THEME, THEMES } from '../core/theme';
import type { Theme } from '../core/theme';
import {
  loadCdnConfig,
  loadGithubConfig,
  loadPicgoConfig,
  loadUploadMode,
  saveCdnConfig,
  saveGithubConfig,
  savePicgoConfig,
  saveUploadMode,
} from '../services/imageUpload';
import type { UploadMode } from '../services/imageUpload';

const defaultMarkdown = `# 01 | 完整排版演示 | /// MARKDOWN GUIDE

这份演示覆盖当前支持的常用 Markdown 语法和公众号高级组件。你可以直接修改左侧内容，右侧会实时呈现效果。

## STEP01 | 标题层级

### 小节标签 | 三级标题支持可选标签

#### 四级标题适合段落内分层

##### 五级标题沿用轻量小标题样式

###### 六级标题适合细节备注

## STEP02 | 行内文字效果

普通正文中可以使用 **重点加粗**、*轻量斜体*、~~删除内容~~、\`行内代码\`，也可以插入[文字链接](https://mp.weixin.qq.com)。

连续书写的第一行会保留换行，
第二行仍然属于同一个段落。

## STEP03 | 列表、引用与分割线

无序列表适合并列信息：

- 主题、版式和图片样式可以自由组合
- 加粗内容支持多种强调效果
- 个人方案支持保存和导入导出

有序列表适合步骤说明：

1. 输入或导入 Markdown 内容
2. 选择风格方案并微调排版
3. 复制结果到公众号编辑器

> 好的排版会帮助读者理解内容层级，也会让重点信息更容易被看到。

---

## STEP04 | 信息卡片与总结卡片

<InfoCard title="关键提示">
信息卡片适合展示提醒、背景信息和单段重点，内部支持 **加粗**、*斜体* 与 \`行内代码\`。
</InfoCard>

<SummaryCard title="本节总结">
总结卡片适合放在章节结尾，也可以同时包含说明和列表。
- 标题负责建立层级
- 强调负责突出关键内容
- 卡片负责收纳结构化信息
</SummaryCard>

<ScrollCard title="长文滑动容器" height="180" hint="滑动查看">
长文容器适合放置接口返回、日志、代码、数据说明和资料摘录。
预览时会限制容器高度，读者可以在卡片内部滑动查看更多内容。
复制到公众号时默认保留内部滚动；如果需要复制后展开全文，可以加入 \`copy="expand"\`。
</ScrollCard>

## STEP05 | 表格与代码块

| 能力 | 当前状态 | 适用场景 |
| :--- | :---: | ---: |
| 标准 Markdown | 已支持 | 日常写作 |
| 高级排版组件 | 已支持 | 总结与提示 |
| 风格方案 | 已支持 | 快速切换整套视觉 |

\`\`\`javascript
function createArticle(title, theme = 'jade') {
  return { title, theme, ready: true };
}
\`\`\`

## STEP06 | 单图与横排图组

单独一行插入一张图片：

![玉石绿抽象插图](/syntax-demo-jade.svg)

同一行连续插入多张图片，会自动组成横排图组：

![蓝色图组示例](/syntax-demo-blue.svg) ![暖色图组示例](/syntax-demo-warm.svg)
`;

const FORMAT_PREFERENCES_STORAGE_KEY = 'ai_format_preferences';
const LINK_FOOTNOTES_KEY = 'gzh_link_footnotes';

/** 预览区工具条随宽度逐级收起：先藏「预览」，再藏分组名，再只留图标，最后折成两行 */
const toolbarDensity = (width: number) => {
  if (!width) return '';
  return [
    width < 720 && ' is-narrow',
    width < 600 && ' is-compact',
    width < 520 && ' is-tight',
    width < 450 && ' is-wrap',
  ].filter(Boolean).join('');
};
const FORMAT_CUSTOM_NOTE_STORAGE_KEY = 'ai_format_custom_note';

function TypesetterView() {
  const [markdown, setMarkdownState] = useState(() => loadDraft() ?? defaultMarkdown);
  const latestMarkdown=useRef(markdown);
  const setMarkdown=useCallback((value:string)=>{latestMarkdown.current=value;setMarkdownState(value);},[]);
  const getLatestMarkdown = useCallback(() => latestMarkdown.current, []);
  const library = useArticleLibrary({ getMarkdown: getLatestMarkdown });
  const [showLibrary, setShowLibrary] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [showDraftPush, setShowDraftPush] = useState(false);
  const [draftSaveState, setDraftSaveState] = useState<'saving' | 'saved' | 'error'>('saving');
  const [previewWidth, setPreviewWidth] = useState<375 | 677>(375);
  const splitPane = useSplitPane();
  const styleBar = useElementWidth<HTMLDivElement>();
  const [linkFootnotes, setLinkFootnotesState] = useState(() => {
    try { return localStorage.getItem(LINK_FOOTNOTES_KEY) !== 'off'; } catch { return true; }
  });
  const setLinkFootnotes = (value: boolean) => {
    setLinkFootnotesState(value);
    try { localStorage.setItem(LINK_FOOTNOTES_KEY, value ? 'on' : 'off'); } catch { /* 只在本次生效 */ }
  };
  const [undoSnapshot, setUndoSnapshot] = useState<UndoSnapshot | null>(()=>loadUndoSnapshot());
  const [pendingImport, setPendingImport] = useState<PendingArticleImport | null>(null);
  const [importError, setImportError] = useState('');
  const [pendingAiResult, setPendingAiResult] = useState<{
    original: string;
    analysis: AiOutputAnalysis;
    /** 结果来源，用于标题、撤销记录和提示；缺省为 AI 排版 */
    label?: string;
  } | null>(null);
  const [showSkillCenter, setShowSkillCenter] = useState<false | 'list' | 'create'>(false);
  const [showWriterProfile, setShowWriterProfile] = useState(false);
  const [isTypesetting, setIsTypesetting] = useState(false);
  const [showFormatPreferences, setShowFormatPreferences] = useState(false);
  const [formatPreferences, setFormatPreferences] = useState<FormatPreferences>(() => {
    try {
      return normalizeFormatPreferences(JSON.parse(localStorage.getItem(FORMAT_PREFERENCES_STORAGE_KEY) || 'null'));
    } catch {
      return normalizeFormatPreferences(null);
    }
  });
  const [formatCustomNote, setFormatCustomNote] = useState(() => {
    try {
      return sanitizeFormatCustomNote(localStorage.getItem(FORMAT_CUSTOM_NOTE_STORAGE_KEY));
    } catch {
      return '';
    }
  });
  const [apiKey, setApiKey] = useState(localStorage.getItem('openai_api_key') || '');
  const [apiBaseUrl, setApiBaseUrl] = useState(localStorage.getItem('openai_api_base') || '');
  const [apiModel, setApiModel] = useState(localStorage.getItem('openai_model') || '');
  const [imageModel, setImageModel] = useState(() => loadImageModel());
  const [showSettings, setShowSettings] = useState(() => new URLSearchParams(location.search).get('settings') === '1');
  const [showCheatsheet, setShowCheatsheet] = useState(false);
  const [activeTheme, setActiveTheme] = useState<Theme>(DEFAULT_THEME);
  const [activeLayoutStyle, setActiveLayoutStyle] = useState<LayoutStyle>(DEFAULT_LAYOUT_STYLE);
  const [activeImageStyle, setActiveImageStyle] = useState<ImageStyle>(DEFAULT_IMAGE_STYLE);
  const [activeEmphasis, setActiveEmphasis] = useState<EmphasisConfig>(DEFAULT_EMPHASIS_CONFIG);
  const [activeTypography, setActiveTypography] = useState<TypographyConfig>(DEFAULT_TYPOGRAPHY_CONFIG);
  const [activeComponentStyle, setActiveComponentStyle] = useState<ComponentStyleConfig>(DEFAULT_COMPONENT_STYLE_CONFIG);
  const [customStyleSchemes, setCustomStyleSchemes] = useState<StyleScheme[]>(loadCustomStyleSchemes);
  const [editingSchemeId, setEditingSchemeId] = useState<string | null>(null);
  const [settingsTab, setSettingsTab] = useState<'ai' | 'cdn' | 'wechat'>('ai');

  const [uploadMode, setUploadMode] = useState<UploadMode>(loadUploadMode());
  const savedCdn = loadCdnConfig();
  const [cdnUploadUrl, setCdnUploadUrl] = useState(savedCdn?.uploadUrl || '');
  const [cdnFieldName, setCdnFieldName] = useState(savedCdn?.fieldName || 'file');
  const [cdnHeaders, setCdnHeaders] = useState(savedCdn?.headers || '');
  const [cdnResponsePath, setCdnResponsePath] = useState(savedCdn?.responsePath || 'data.url');
  const [picgoConfig, setPicgoConfig] = useState(() => loadPicgoConfig());
  const [githubConfig, setGithubConfig] = useState(() => loadGithubConfig());

  const [toastItems, setToastItems] = useState<ToastItem[]>([]);
  const [showImageExportPanel, setShowImageExportPanel] = useState(false);
  const currentStyleSelection = {
    themeId: activeTheme.id,
    layoutId: activeLayoutStyle.id,
    imageStyleId: activeImageStyle.id,
    emphasis: activeEmphasis,
    typography: activeTypography,
    componentStyle: activeComponentStyle,
  };
  const activeStyleScheme = findActiveStyleScheme(
    currentStyleSelection,
    [...customStyleSchemes, ...STYLE_SCHEMES],
  );
  const editingScheme = editingSchemeId
    ? customStyleSchemes.find((scheme) => scheme.id === editingSchemeId)
    : undefined;
  const editingDirty = Boolean(
    editingScheme && !styleSchemeMatchesSelection(editingScheme, currentStyleSelection),
  );
  const currentSchemePreview = {
    paper: activeLayoutStyle.id === 'dark' ? '#0F172A' : '#FFFFFF',
    ink: activeLayoutStyle.id === 'dark' ? '#E2E8F0' : '#1F2937',
    accent: activeTheme.primary,
    soft: activeEmphasis.color,
  };

  const editorRef = useRef<HTMLTextAreaElement>(null);
  const previewScrollRef = useRef<HTMLDivElement>(null);
  const isSyncingLeft = useRef(false);
  const isSyncingRight = useRef(false);
  const scrollSyncRafRef = useRef<number | null>(null);
  const dismissToast = (id: string) => {
    setToastItems((current) => current.filter((item) => item.id !== id));
  };

  const pushToast = (tone: ToastTone, title: string, message?: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    setToastItems((current) => [...current, { id, tone, title, message }]);
    window.setTimeout(() => {
      setToastItems((current) => current.filter((item) => item.id !== id));
    }, 3600);
  };

  // 草稿自动保存：停止输入 800ms 后写入本地；存储写满时只提醒一次
  useEffect(()=>{
    const flush=()=>saveDraft(latestMarkdown.current);
    const beforeUnload=(event:BeforeUnloadEvent)=>{if(!flush()){event.preventDefault();event.returnValue='';}};
    window.addEventListener('beforeunload',beforeUnload);window.addEventListener('pagehide',flush);
    return()=>{window.removeEventListener('beforeunload',beforeUnload);window.removeEventListener('pagehide',flush);flush();};
  },[]);
  const draftSaveFailedRef = useRef(false);
  useEffect(() => {
    setDraftSaveState('saving');
    const timer = window.setTimeout(() => {
      const ok = saveDraft(markdown);
      setDraftSaveState(ok ? 'saved' : 'error');
      if (!ok && !draftSaveFailedRef.current) {
        draftSaveFailedRef.current = true;
        pushToast('error', '草稿自动保存失败', '浏览器本地存储已满（base64 图片很占空间），建议改用图床上传图片。');
      } else if (ok) {
        draftSaveFailedRef.current = false;
      }
    }, 800);
    return () => window.clearTimeout(timer);
  }, [markdown]);

  // 停止输入后把正文同步进文章库（并按规则存历史版本）
  const { scheduleSync } = library;
  useEffect(() => { scheduleSync(); }, [markdown, scheduleSync]);

  /** 记录可撤销的整篇替换；同时把替换前的内容存成一个历史版本 */
  const recordUndo = (snapshot: UndoSnapshot) => {
    setUndoSnapshot(snapshot);
    void library.saveVersion(snapshot.markdown, `${snapshot.label}之前`).catch(() => undefined);
  };

  // 发布前检查：跟着正文实时算，打字时用低优先级的值，避免卡顿
  const deferredMarkdown = useDeferredValue(markdown);
  const articleTitle = library.title;
  const articleAuthor = library.current?.meta.author;
  const articleDigest = library.current?.meta.digest;
  const publishReport = useMemo(() => runPublishChecks(deferredMarkdown, {
    title: articleTitle,
    author: articleAuthor,
    digest: articleDigest,
    linkFootnotes,
  }), [deferredMarkdown, articleTitle, articleAuthor, articleDigest, linkFootnotes]);

  /** 编辑器跳到第 line 行并选中这一行 */
  const jumpToLine = (line: number) => {
    const editor = editorRef.current;
    if (!editor) return;
    const lines = editor.value.split('\n');
    const start = lines.slice(0, line - 1).reduce((sum, text) => sum + text.length + 1, 0);
    const end = start + (lines[line - 1]?.length ?? 0);
    editor.focus();
    editor.setSelectionRange(start, end);
    const ratio = editor.value.length ? start / editor.value.length : 0;
    editor.scrollTop = Math.max(0, ratio * editor.scrollHeight - editor.clientHeight / 3);
  };

  /** 打开文章库里的另一篇：换正文，撤销记录和 AI 学习基线都只属于上一篇 */
  const showArticle = (article: Article) => {
    setMarkdown(article.markdown);
    saveDraft(article.markdown);
    setUndoSnapshot(null);
    saveUndoSnapshot(null);
    clearLearningBaseline();
    setPendingAiResult(null);
    editorRef.current?.scrollTo({ top: 0 });
    previewScrollRef.current?.scrollTo({ top: 0 });
  };
  const libraryAction = async (action: () => Promise<void>, failure: string) => {
    try { await action(); }
    catch (e) { pushToast('error', failure, e instanceof Error ? e.message : String(e)); }
  };
  const openArticle = (id: string) => libraryAction(async () => {
    const article = await library.switchTo(id);
    if (article) showArticle(article);
    setShowLibrary(false);
  }, '打开文章失败');
  const createArticle = () => libraryAction(async () => {
    showArticle(await library.create());
    setShowLibrary(false);
    window.setTimeout(() => {
      const editor = editorRef.current;
      if (editor) { editor.focus(); editor.setSelectionRange(2, 5); }
    }, 50);
  }, '新建文章失败');
  const deleteArticle = (id: string) => libraryAction(async () => {
    const next = await library.remove(id);
    if (next) showArticle(next);
    pushToast('success', '文章已删除');
  }, '删除失败');
  const restoreVersion = (version: ArticleVersion) => {
    replaceMarkdownWithUndo(version.markdown, '恢复历史版本');
    setShowHistory(false);
    pushToast('success', '已恢复到这个版本', '恢复前的内容也存成了一个版本；AI 助手菜单里可以撤销。');
  };

  /** 整篇替换正文前先留一份快照，之后可以从「AI 助手」菜单撤销 */
  const replaceMarkdownWithUndo = (nextMarkdown: string, label: string) => {
    if (nextMarkdown === markdown) return;
    const snapshot = { label, markdown, savedAt: Date.now() };
    recordUndo(snapshot);
    saveUndoSnapshot(snapshot);
    setMarkdown(nextMarkdown);
  };

  const illustration = useIllustration({
    markdown,
    getLatestMarkdown: () => latestMarkdown.current,
    layoutStyleId: activeLayoutStyle.id,
    themeId: activeTheme.id,
    accentColor: activeTheme.primary,
    replaceMarkdown: replaceMarkdownWithUndo,
    notify: pushToast,
  });

  const writerProfile = useWriterProfile({ apiKey, apiBaseUrl, apiModel, notify: pushToast });

  const skillRunner = useSkills({
    markdown,
    apiKey,
    apiBaseUrl,
    apiModel,
    notify: pushToast,
    onMissingApiKey: () => setShowSettings(true),
    onRewriteResult: (result) => setPendingAiResult(result),
  });
  const skillMenuItems = skillRunner.skills.length
    ? skillRunner.skills.map((entry) => ({
      key: `skill-${entry.id}`,
      label: skillRunner.runningId === entry.id ? `${entry.skill.displayName}（运行中…）` : entry.skill.displayName,
      hint: `${entry.output === 'rewrite' ? '改写全文' : '生成内容'}${entry.skill.description && entry.skill.description !== entry.skill.displayName ? ` · ${entry.skill.description}` : ''}`,
      icon: <Puzzle className={`mr-2.5 h-4 w-4 ${entry.output === 'rewrite' ? 'text-amber-500' : 'text-sky-500'} ${skillRunner.runningId === entry.id ? 'animate-pulse' : ''}`} />,
      disabled: skillRunner.runningId !== null,
      onSelect: () => void skillRunner.runSkill(entry),
    }))
    : [];
  const exportSkill = (entry: { id: string; skill: { displayName: string } }) => {
    const source = getSkillSource(entry.id);
    if (!source) return;
    const url = URL.createObjectURL(new Blob([source], { type: 'text/markdown;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = markdownFileName(`${entry.skill.displayName}.SKILL`);
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const handleInsertSkillSnippet = (text: string, position: 'start' | 'end') => {
    const current = latestMarkdown.current.trim();
    const next = position === 'start' ? `${text.trim()}\n\n${current}` : `${current}\n\n${text.trim()}`;
    replaceMarkdownWithUndo(next, '插入 Skill 内容');
    pushToast('success', position === 'start' ? '已插到正文开头' : '已插到正文末尾', '如需恢复，可在「AI 助手」菜单中撤销。');
  };

  const handleUndoReplace = () => {
    if (!undoSnapshot) return;
    clearLearningBaseline();
    // 撤销本身也可以再撤销回来
    const reverse: UndoSnapshot = { label: `撤销「${undoSnapshot.label}」`, markdown:latestMarkdown.current, savedAt: Date.now() };
    const keys=draftKeys();
    const writes=new Map([[keys.draft,undoSnapshot.markdown],[keys.undo,JSON.stringify(reverse)]] as Array<[string,string|null]>);
    try{atomicDraftWrite(localStorage,writes);}catch{pushToast('error','撤销失败','本机保存失败，当前正文保持原样。');return;}
    setMarkdown(undoSnapshot.markdown);
    recordUndo(reverse);
    pushToast('success', '已恢复', `已回到「${undoSnapshot.label}」之前的内容。`);
  };

  const handleExternalImport = (
    title: string,
    importedMarkdown: string,
    sourceKind: PendingArticleImport['sourceKind'],
  ) => {
    setPendingImport({title, markdown: importedMarkdown, sourceKind});
    setImportError('');
  };

  const confirmExternalImport = (mode: 'replace' | 'append') => {
    // 导入了新内容，之前采用的 AI 结果不再适合作为学习基线
    if (mode === 'replace') clearLearningBaseline();
    if (!pendingImport) return;
    const {title,markdown: importedMarkdown,sourceKind} = pendingImport;
    const current = latestMarkdown.current;
    const next = mode === 'append' && current.trim() ? current + '\n\n' + importedMarkdown : importedMarkdown;
    const snapshot = { label: mode === 'append' ? '导入追加' : '导入覆盖', markdown: current, savedAt: Date.now() };
    const keys = draftKeys();
    try { atomicDraftWrite(localStorage, new Map([[keys.undo, JSON.stringify(snapshot)], [keys.draft, next]])); }
    catch { setImportError('本机保存失败，未导入。请先导出当前正文，再重试。'); return; }
    recordUndo(snapshot);
    setMarkdown(next);
    setPendingImport(null);
    if (sourceKind === 'markdown') {
      pushToast('success', 'Markdown 文件已导入', title);
    } else {
      pushToast(
        'info',
        '纯文本已导入,建议先用 AI 排版',
        `${title}，可通过“AI 助手”补充标题层级与重点。`,
      );
    }
  };

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const handleLocalFilePick = (ev: ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = ''; // 允许连续选同一个文件
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      pushToast('error', '文件过大', '仅支持 2MB 以内的 .md / .txt 文件');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      const ext = (file.name.match(/\.([^.]+)$/)?.[1] || '').toLowerCase();
      const kind: 'markdown' | 'plaintext' =
        ext === 'md' || ext === 'markdown' ? 'markdown' : 'plaintext';
      handleExternalImport(file.name, text, kind);
    };
    reader.onerror = () => {
      pushToast('error', '读取失败', '文件无法解析为文本,请确认编码为 UTF-8');
    };
    reader.readAsText(file, 'utf-8');
  };

  useEffect(() => () => {
    if (scrollSyncRafRef.current !== null) {
      window.cancelAnimationFrame(scrollSyncRafRef.current);
    }
  }, []);

  const handleEditorScroll = () => {
    // rAF 节流：一次滚动事件帧内只同步一次预览滚动位置
    if (scrollSyncRafRef.current !== null) return;

    scrollSyncRafRef.current = window.requestAnimationFrame(() => {
      scrollSyncRafRef.current = null;

      if (isSyncingLeft.current) {
        isSyncingLeft.current = false;
        return;
      }

      const editor = editorRef.current;
      const preview = previewScrollRef.current;
      if (!editor || !preview) return;

      const editorScrollableHeight = editor.scrollHeight - editor.clientHeight;
      if (editorScrollableHeight <= 0) return;

      const percentage = editor.scrollTop / editorScrollableHeight;
      const previewScrollableHeight = preview.scrollHeight - preview.clientHeight;

      isSyncingRight.current = true;
      preview.scrollTop = percentage * previewScrollableHeight;
    });
  };

  const handlePreviewScroll = () => {
    if (isSyncingRight.current) {
      isSyncingRight.current = false;
      return;
    }

    const editor = editorRef.current;
    const preview = previewScrollRef.current;
    if (!editor || !preview) return;

    const previewScrollableHeight = preview.scrollHeight - preview.clientHeight;
    if (previewScrollableHeight <= 0) return;

    const percentage = preview.scrollTop / previewScrollableHeight;
    const editorScrollableHeight = editor.scrollHeight - editor.clientHeight;

    isSyncingLeft.current = true;
    editor.scrollTop = percentage * editorScrollableHeight;
  };

  const handleCopy = async () => {
    const element = document.getElementById('wechat-article-preview');
    if (!element) {
      pushToast('info', '请先打开公众号预览', '切换到公众号预览后，再复制排版内容。');
      return;
    }
    await waitForPreviewSettled(element);
    const { root, issues } = buildWechatCopyRoot(element);
    if (issues.length) console.warn('[公众号兼容检查]', issues);
    const method = await copyWechatArticle(root);
    if (method === 'failed') {
      pushToast('error', '复制失败', '请重试，或检查浏览器剪贴板权限。');
      return;
    }
    if (method === 'text') {
      pushToast('info', '已复制纯文本', '当前浏览器未能复制富文本，剪贴板中不含排版样式。');
      return;
    }
    const important = issues.filter(issue => issue.level === 'error' || issue.rule.endsWith('-image-source'));
    if (important.length) pushToast('info', '已复制，请核对内容', important.slice(0, 2).map(issue => issue.message).join('；'));
    else if (blockingIssues(publishReport).length) {
      const pending = blockingIssues(publishReport);
      pushToast('info', `已复制，发布前还有 ${pending.length} 项要看一下`, pending.slice(0, 2).map((issue) => issue.title).join('；') + '。点编辑区右上角查看。');
    }
    else pushToast('success', '复制成功', '公众号富文本已复制到剪贴板。');
    writerProfile.learnFromEdits(latestMarkdown.current);
  };

  const handleAITypeset = async () => {
    if (!apiKey.trim()) {
      pushToast('info', '需要配置 API Key', '请先在工作台设置中配置个人 API Key。');
      setShowSettings(true);
      return;
    }

    // 先选排版偏好，确认后再发请求
    setShowFormatPreferences(true);
  };

  const runAITypeset = async () => {
    setShowFormatPreferences(false);
    // 没点「整理成选项」也照样整理一遍：能识别的并入选项，其余作为补充要求
    const parsed = parseFormatRequest(formatCustomNote);
    const preferences = { ...formatPreferences, ...parsed.preferences };
    const customNote = sanitizeFormatCustomNote(parsed.rest);
    setFormatPreferences(preferences);
    setFormatCustomNote(customNote);
    try {
      localStorage.setItem(FORMAT_PREFERENCES_STORAGE_KEY, JSON.stringify(preferences));
      localStorage.setItem(FORMAT_CUSTOM_NOTE_STORAGE_KEY, customNote);
    } catch { /* 偏好只是便利功能，存不下不影响本次排版 */ }

    setIsTypesetting(true);
    const original = markdown;
    try {
      const rawOutput = await getAITypesetMarkdown(apiKey.trim(), original, apiBaseUrl.trim(), apiModel.trim(), preferences, customNote);
      // 结果不直接落地：先给用户看对比和截断检查，确认后再替换
      setPendingAiResult({ original, analysis: analyzeAiTypesetOutput(original, rawOutput) });
    } catch (error) {
      console.error('AI 排版失败:', error);
      pushToast('error', 'AI 排版失败', errorMessage(error, '请稍后重试。'));
    } finally {
      setIsTypesetting(false);
    }
  };

  const handleAcceptAiResult = () => {
    if (!pendingAiResult) return;
    const label = pendingAiResult.label || 'AI 排版';
    replaceMarkdownWithUndo(pendingAiResult.analysis.cleaned, label);
    // 记下 AI 给出的版本；发布前作者若再改动，就从这些改动里学习偏好
    setLearningBaseline(pendingAiResult.analysis.cleaned, label);
    setPendingAiResult(null);
    pushToast('success', `${label}结果已采用`, '如需恢复原文，可在「AI 助手」菜单中撤销。');
  };

  const handleThemeSelect = (theme: Theme) => {
    setActiveTheme(theme);
    setActiveEmphasis((current) => ({
      ...current,
      color: (theme.emphasis || theme.highlight).toUpperCase(),
    }));
  };

  const handleLayoutSelect = (layoutStyle: LayoutStyle) => {
    setActiveLayoutStyle(layoutStyle);
    setActiveTypography(createTypographyConfigForLayout(layoutStyle.id));
    setActiveComponentStyle(DEFAULT_COMPONENT_STYLE_CONFIG);
  };

  const handleApplyStyleScheme = (scheme: StyleScheme, keepEditing = false) => {
    if (!keepEditing && editingSchemeId && editingDirty) {
      const shouldDiscard = window.confirm('当前方案有未保存修改，确定放弃吗？');
      if (!shouldDiscard) return;
    }
    setEditingSchemeId(keepEditing ? scheme.id : null);
    setActiveTheme(THEMES[scheme.themeId] || DEFAULT_THEME);
    setActiveLayoutStyle(LAYOUT_STYLES[scheme.layoutId] || DEFAULT_LAYOUT_STYLE);
    setActiveImageStyle(IMAGE_STYLES[scheme.imageStyleId] || DEFAULT_IMAGE_STYLE);
    setActiveEmphasis({ ...scheme.emphasis });
    setActiveTypography({ ...scheme.typography });
    setActiveComponentStyle({ ...scheme.componentStyle });
  };

  const updateCustomStyleSchemes = (
    updater: (current: StyleScheme[]) => StyleScheme[],
  ) => {
    setCustomStyleSchemes((current) => {
      const next = updater(current).slice(0, 30);
      saveCustomStyleSchemes(next);
      return next;
    });
  };

  const handleCreateCustomStyleScheme = (name: string) => {
    const scheme = createCustomStyleScheme(name, currentStyleSelection, currentSchemePreview);

    updateCustomStyleSchemes((current) => [scheme, ...current]);
    setEditingSchemeId(scheme.id);
    pushToast('success', '方案已创建', `“${scheme.name}”已保存到当前浏览器。`);
  };

  const handleEditCustomStyleScheme = (scheme: StyleScheme) => {
    handleApplyStyleScheme(scheme, true);
    setEditingSchemeId(scheme.id);
    pushToast('success', '已进入编辑', `现在可以调整“${scheme.name}”的排版配置。`);
  };

  const handleEditFeaturedStyleScheme = (scheme: StyleScheme) => {
    const duplicated = duplicateAsCustomStyleScheme(scheme);
    updateCustomStyleSchemes((current) => [duplicated, ...current]);
    handleApplyStyleScheme(duplicated, true);
    setEditingSchemeId(duplicated.id);
    pushToast('success', '已复制并进入编辑', `“${duplicated.name}”已加入我的方案。`);
  };

  const handleSaveEditingStyleScheme = () => {
    if (!editingSchemeId || !editingScheme) return;
    const updated = updateCustomStyleScheme(editingScheme, currentStyleSelection, currentSchemePreview);
    updateCustomStyleSchemes((current) => current.map((scheme) => (
      scheme.id === updated.id ? updated : scheme
    )));
    pushToast('success', '修改已保存', `“${updated.name}”已更新。`);
  };

  const handleSaveAsStyleScheme = (name: string) => {
    const scheme = createCustomStyleScheme(name, currentStyleSelection, currentSchemePreview);
    updateCustomStyleSchemes((current) => [scheme, ...current]);
    setEditingSchemeId(scheme.id);
    pushToast('success', '方案已另存', `“${scheme.name}”已加入我的方案。`);
  };

  const handleResetEditingStyleScheme = () => {
    if (!editingScheme) return;
    handleApplyStyleScheme(editingScheme, true);
    pushToast('success', '已恢复保存版本', `“${editingScheme.name}”的未保存修改已撤销。`);
  };

  const handleDuplicateStyleScheme = (scheme: StyleScheme) => {
    const duplicated = duplicateAsCustomStyleScheme(scheme);
    updateCustomStyleSchemes((current) => [duplicated, ...current]);
    pushToast('success', '方案已复制', `“${duplicated.name}”已加入我的方案。`);
  };

  const handleDeleteCustomStyleScheme = (schemeId: string) => {
    const scheme = customStyleSchemes.find((item) => item.id === schemeId);
    updateCustomStyleSchemes((current) => current.filter((item) => item.id !== schemeId));
    if (editingSchemeId === schemeId) setEditingSchemeId(null);
    pushToast('success', '方案已删除', scheme ? `“${scheme.name}”已从当前浏览器移除。` : undefined);
  };

  const handleMoveCustomStyleScheme = (schemeId: string, direction: -1 | 1) => {
    updateCustomStyleSchemes((current) => {
      const index = current.findIndex((item) => item.id === schemeId);
      const targetIndex = index + direction;
      if (index < 0 || targetIndex < 0 || targetIndex >= current.length) return current;

      const next = [...current];
      [next[index], next[targetIndex]] = [next[targetIndex], next[index]];
      return next;
    });
  };

  const handleImportCustomStyleSchemes = (raw: string) => {
    try {
      const imported = parseImportedStyleSchemes(raw);
      if (imported.length === 0) {
        pushToast('error', '导入失败', '文件中没有可用的风格方案。');
        return;
      }

      updateCustomStyleSchemes((current) => [...imported, ...current]);
      setEditingSchemeId(null);
      pushToast('success', '方案已导入', `已加入 ${imported.length} 套风格方案。`);
    } catch {
      pushToast('error', '导入失败', '请选择有效的 JSON 方案文件。');
    }
  };

  const handleExportCustomStyleSchemes = () => {
    if (customStyleSchemes.length === 0) return;

    const blob = new Blob([serializeCustomStyleSchemes(customStyleSchemes)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `wechat-style-schemes-${new Date().toISOString().slice(0, 10)}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
    pushToast('success', '方案已导出', `已导出 ${customStyleSchemes.length} 套个人方案。`);
  };

  const saveSettings = () => {
    localStorage.setItem('openai_api_key', apiKey.trim());
    localStorage.setItem('openai_api_base', apiBaseUrl);
    localStorage.setItem('openai_model', apiModel);
    localStorage.setItem(IMAGE_MODEL_KEY, imageModel.trim());

    saveUploadMode(uploadMode);
    savePicgoConfig(picgoConfig);
    saveGithubConfig(githubConfig);
    saveCdnConfig({
      uploadUrl: cdnUploadUrl,
      fieldName: cdnFieldName || 'file',
      headers: cdnHeaders,
      responsePath: cdnResponsePath || 'data.url',
    });

    setShowSettings(false);
  };


  return (
    <div className="typesetter-root">
      <ToastStack items={toastItems} onDismiss={dismissToast} position="bottom" />

      <WorkbenchShell
        draftState={draftSaveState}
        title={(
          <button className="wb-title-button" onClick={() => { void library.refresh(); setShowLibrary(true); }} title="我的文章：切换、新建、重命名" aria-label={`当前文章：${library.title}，打开文章列表`}>
            <span>{library.title}</span><ChevronDown size={14} />
          </button>
        )}
        onHistory={() => setShowHistory(true)}
        onSettings={() => setShowSettings(true)}
        onHelp={() => setShowCheatsheet(true)}
        actions={(<>
          <HeaderMenu
            label="AI 助手"
            icon={<Sparkles className="mr-1.5 h-4 w-4 wb-ai-icon" />}
            buttonClassName="wb-button wb-ai-button"
            menuClassName="w-64"
            items={[
              { key: 'sec-write', section: '我的 Skill' },
              ...skillMenuItems,
              {
                key: 'skill-new',
                label: skillMenuItems.length ? '新建 Skill…' : '新建第一个 Skill…',
                hint: skillMenuItems.length ? undefined : '把常让 AI 做的事写成 Skill，一点就能用',
                icon: <Plus className="mr-2.5 h-4 w-4 text-emerald-600" />,
                onSelect: () => setShowSkillCenter('create'),
              },
              { key: 'sec-layout', section: '排版与配图' },
              {
                key: 'ai-typeset',
                label: isTypesetting ? 'AI 排版中…' : 'AI 一键排版',
                hint: '自动拆小标题、加粗、加组件',
                icon: <Wand2 className={`mr-2.5 h-4 w-4 text-amber-500 ${isTypesetting ? 'animate-spin' : ''}`} />,
                disabled: isTypesetting,
                onSelect: () => void handleAITypeset(),
              },
              {
                key: 'illustration-plan',
                label: illustration.isPlanning ? '分析配图中…' : '智能配图',
                hint: '找出该配图的位置并生成',
                icon: <ImagePlus className={`mr-2.5 h-4 w-4 text-sky-500 ${illustration.isPlanning ? 'animate-pulse' : ''}`} />,
                disabled: illustration.isPlanning,
                onSelect: () => void illustration.requestPlan(),
              },
              { key: 'sec-mine', section: '我的' },
              {
                key: 'writer-profile',
                label: writerProfile.learning ? '我的写作档案（学习中…）' : '我的写作档案',
                icon: <BookUser className={`mr-2.5 h-4 w-4 text-emerald-600 ${writerProfile.learning ? 'animate-pulse' : ''}`} />,
                onSelect: () => { writerProfile.refresh(); setShowWriterProfile(true); },
              },
              {
                key: 'skill-center',
                label: 'Skill 中心',
                hint: '新建、导入、编辑、删除 Skill',
                icon: <Puzzle className="mr-2.5 h-4 w-4 text-slate-500" />,
                onSelect: () => setShowSkillCenter('list'),
              },
              ...(undoSnapshot ? [{
                key: 'undo-replace',
                label: `撤销：${undoSnapshot.label}`,
                icon: <Undo2 className="mr-2.5 h-4 w-4 text-slate-500" />,
                onSelect: handleUndoReplace,
              }] : []),
            ]}
          />
          <div className="wb-split-button">
            <button onClick={handleCopy} className="wb-button wb-primary-button">
              <Copy className="h-4 w-4" />
              复制到公众号
            </button>
            <HeaderMenu
              label=""
              ariaLabel="更多发布方式"
              buttonClassName="wb-button wb-primary-button wb-split-toggle"
              menuClassName="w-64"
              items={[
                {
                  key: 'push-draft',
                  label: '推送到公众号草稿箱',
                  hint: '图片自动上传，不用复制粘贴（桌面版）',
                  icon: <Send className="mr-2.5 h-4 w-4 text-emerald-600" />,
                  onSelect: () => setShowDraftPush(true),
                },
                {
                  key: 'export-image',
                  label: '导出图片',
                  hint: '长图、分页切图、封面、小红书图文',
                  icon: <ImageDown className="mr-2.5 h-4 w-4 text-pink-500" />,
                  onSelect: () => setShowImageExportPanel(true),
                },
              ]}
            />
          </div>
        </>)}
      >

      <main
        ref={splitPane.containerRef}
        className={`wb-editor-grid${splitPane.dragging ? ' is-resizing' : ''}`}
        style={{ gridTemplateColumns: `minmax(0, ${splitPane.split}fr) minmax(0, ${100 - splitPane.split}fr)` }}
      >
        <section className="wb-editor-pane" aria-label="正文编辑">
          <div className="wb-pane-bar">
            <div className="wb-bar-group">
              <input
                ref={fileInputRef}
                type="file"
                accept=".md,.markdown,.txt"
                onChange={handleLocalFilePick}
                className="hidden"
              />
              <button className="wb-bar-button" onClick={() => fileInputRef.current?.click()} title="打开本地 .md / .txt 文件">
                <FolderOpen className="h-3.5 w-3.5" />打开
              </button>
              <ArticleImages markdown={markdown} onReplace={(expected,next)=>{
                if(latestMarkdown.current!==expected)throw Error('正文已变化，请重新选择图片');
                const snapshot={label:'替换文章图片',markdown:expected,savedAt:Date.now()};
                const keys=draftKeys();
                try{atomicDraftWrite(localStorage,new Map([[keys.undo,JSON.stringify(snapshot)],[keys.draft,next]]));}
                catch{throw Error('本机保存失败，正文中的图片未替换，请先导出文章。');}
                recordUndo(snapshot);setMarkdown(next);
              }}/>
            </div>
            <PublishCheck report={publishReport} onJump={jumpToLine} />
          </div>
          <div className="wb-editor-body">
            <Editor
              value={markdown}
              onChange={setMarkdown}
              editorRef={editorRef}
              onScroll={handleEditorScroll}
              onUploadFallback={(reason) => pushToast('error', '图片没有传到图床', `已先嵌成 Base64。${reason}`)}
            />
          </div>
        </section>

        <div className="wb-splitter" style={{ left: `${splitPane.split}%` }} {...splitPane.handleProps} />

        <section className="wb-preview-pane" aria-label="公众号预览">
          <div ref={styleBar.ref} className={`wb-pane-bar wb-style-bar${toolbarDensity(styleBar.width)}`} aria-label="文章外观">
            <div className="wb-bar-group">
              <span className="wb-bar-label" aria-hidden="true">主题</span>
              <div className="wb-theme-dots" role="group" aria-label="主题色">
                {Object.values(THEMES).map((theme) => (
                  <button
                    key={theme.id}
                    onClick={() => handleThemeSelect(theme)}
                    className="wb-theme-dot"
                    style={{ background: theme.primary }}
                    title={theme.name}
                    aria-label={theme.name}
                    aria-pressed={activeTheme.id === theme.id}
                  />
                ))}
              </div>
              <span className="wb-bar-divider" aria-hidden="true" />
              <span className="wb-bar-label" aria-hidden="true">版式</span>
              <select
                value={activeLayoutStyle.id}
                aria-label="文章版式"
                title="文章版式"
                onChange={(event) => handleLayoutSelect(LAYOUT_STYLES[event.target.value])}
                className="wb-bar-select"
              >
                {Object.values(LAYOUT_STYLES).map((style) => (
                  <option key={style.id} value={style.id}>{style.name}</option>
                ))}
              </select>
              <span className="wb-bar-divider" aria-hidden="true" />
              <span className="wb-bar-break" aria-hidden="true" />
              <StyleSchemeControl
                activeSchemeId={activeStyleScheme?.id}
                customSchemes={customStyleSchemes}
                editingSchemeId={editingSchemeId}
                editingDirty={editingDirty}
                onApply={handleApplyStyleScheme}
                onCreate={handleCreateCustomStyleScheme}
                onEdit={handleEditCustomStyleScheme}
                onEditFeatured={handleEditFeaturedStyleScheme}
                onDuplicate={handleDuplicateStyleScheme}
                onDelete={handleDeleteCustomStyleScheme}
                onMove={handleMoveCustomStyleScheme}
                onSaveEditing={handleSaveEditingStyleScheme}
                onSaveAs={handleSaveAsStyleScheme}
                onResetEditing={handleResetEditingStyleScheme}
                onImport={handleImportCustomStyleSchemes}
                onExport={handleExportCustomStyleSchemes}
              />
              <TypographyControl
                value={activeTypography}
                emphasisValue={activeEmphasis}
                themeColor={activeTheme.emphasis || activeTheme.highlight}
                layoutId={activeLayoutStyle.id}
                onChange={setActiveTypography}
                onEmphasisChange={setActiveEmphasis}
              />
              <ComponentStyleControl
                value={activeComponentStyle}
                themeColor={activeTheme.primary}
                onChange={setActiveComponentStyle}
                imageStyle={{
                  value: activeImageStyle.id,
                  options: Object.values(IMAGE_STYLES),
                  onChange: (id) => setActiveImageStyle(IMAGE_STYLES[id]),
                }}
                linkFootnotes={{ value: linkFootnotes, onChange: setLinkFootnotes }}
              />
            </div>
            <span className="wb-bar-label wb-bar-label-end" aria-hidden="true">预览</span>
            <div className="wb-segmented" role="group" aria-label="预览宽度">
              <button aria-pressed={previewWidth === 375} onClick={() => setPreviewWidth(375)} title="手机 375px" aria-label="手机宽度预览"><Smartphone className="h-3.5 w-3.5" /></button>
              <button aria-pressed={previewWidth === 677} onClick={() => setPreviewWidth(677)} title="宽屏 677px" aria-label="宽屏预览"><Monitor className="h-3.5 w-3.5" /></button>
            </div>
          </div>

          {editingScheme && (
            <div className="wb-scheme-editing" role="status">
              <Pencil className="h-3.5 w-3.5" />
              <span className="wb-scheme-editing-name">正在编辑方案「{editingScheme.name}」</span>
              <span className="wb-scheme-editing-state">{editingDirty ? '有未保存的修改' : '已保存'}</span>
              <span className="wb-scheme-editing-actions">
                <button type="button" onClick={handleResetEditingStyleScheme} disabled={!editingDirty}>恢复</button>
                <button type="button" onClick={handleSaveEditingStyleScheme} disabled={!editingDirty} className="is-primary">保存</button>
                <button type="button" onClick={() => {
                  if (editingDirty && !window.confirm('还有修改没保存，确定结束编辑吗？没保存的修改仍然显示在预览里，但不会写进方案。')) return;
                  setEditingSchemeId(null);
                }}>完成编辑</button>
              </span>
            </div>
          )}
          {previewWidth === 375 ? (
            <div className="wb-preview-scroll is-phone">
              <PhoneFrame title={library.title} author={library.current?.meta.author} scrollRef={previewScrollRef} onScroll={handlePreviewScroll}>
                <div data-preview-frame data-width={375} className="wb-preview-frame is-phone">
              <Preview
                markdown={markdown}
                theme={activeTheme}
                layoutStyle={activeLayoutStyle}
                imageStyle={activeImageStyle}
                emphasis={activeEmphasis}
                typography={activeTypography}
                componentStyle={activeComponentStyle}
                linkFootnotes={linkFootnotes}
              />
                </div>
              </PhoneFrame>
            </div>
          ) : (
            <div
              ref={previewScrollRef}
              onScroll={handlePreviewScroll}
              className="wb-preview-scroll"
            >
              <div
                style={{ width: `${previewWidth}px`, margin: '0 auto' }}
                data-preview-frame
                data-width={previewWidth}
                className="wb-preview-frame"
              >
              <Preview
                markdown={markdown}
                theme={activeTheme}
                layoutStyle={activeLayoutStyle}
                imageStyle={activeImageStyle}
                emphasis={activeEmphasis}
                typography={activeTypography}
                componentStyle={activeComponentStyle}
                linkFootnotes={linkFootnotes}
              />
              </div>
            </div>
          )}
        </section>
      </main>
      </WorkbenchShell>

      {pendingImport && <ImportArticleModal source={pendingImport} error={importError} hasContent={Boolean(markdown.trim())} onImport={confirmExternalImport} onClose={() => { setPendingImport(null); setImportError(''); }} />}

      {showSettings && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4 backdrop-blur-md animate-in fade-in duration-200">
          <div data-ui-surface role="dialog" aria-modal="true" aria-labelledby="workbench-settings-title" className="m-4 max-h-[calc(100dvh-2rem)] w-[480px] max-w-full overflow-y-auto rounded-[20px] bg-white/95 p-8 shadow-2xl ring-1 ring-black/5 animate-in zoom-in-95 duration-200">
            <div className="mb-6 flex items-center justify-between gap-3"><h3 id="workbench-settings-title" className="text-xl font-bold text-gray-900">工作台设置</h3><button type="button" aria-label="关闭工作台设置" onClick={() => setShowSettings(false)} className="rounded-lg px-2 py-1 text-xl text-gray-500 hover:bg-gray-100">×</button></div>

            <UiSkinControl />

            <div className="mb-5 flex space-x-1 rounded-lg bg-gray-100 p-1">
              <button
                onClick={() => setSettingsTab('ai')}
                className={`flex-1 rounded-md py-1.5 text-sm font-medium transition-colors ${
                  settingsTab === 'ai'
                    ? 'bg-white text-gray-800 shadow-sm'
                    : 'text-gray-500 hover:text-gray-700'
                }`}
              >
                AI 排版
              </button>
              <button
                onClick={() => setSettingsTab('cdn')}
                className={`flex-1 rounded-md py-1.5 text-sm font-medium transition-colors ${
                  settingsTab === 'cdn'
                    ? 'bg-white text-gray-800 shadow-sm'
                    : 'text-gray-500 hover:text-gray-700'
                }`}
              >
                图片上传
              </button>
              <button
                onClick={() => setSettingsTab('wechat')}
                className={`flex-1 rounded-md py-1.5 text-sm font-medium transition-colors ${
                  settingsTab === 'wechat'
                    ? 'bg-white text-gray-800 shadow-sm'
                    : 'text-gray-500 hover:text-gray-700'
                }`}
              >
                公众号
              </button>
            </div>

            {settingsTab === 'wechat' && (
              <div className="mb-4 space-y-3">
                <p className="text-sm leading-6 text-gray-500">连接公众号后，可以从「复制到公众号」旁边的箭头把文章直接推送到草稿箱，图片会自动上传。</p>
                <WechatCredentialsForm />
              </div>
            )}

            {settingsTab === 'ai' && (
              <div className="mb-4 space-y-4">
                <p className="text-sm leading-6 text-gray-500">配置保存在本机，请求直接发送到你填写的服务商；调用费用由你的 API 账户承担。接口需支持跨域访问。</p>
                <div>
                  <label htmlFor="personal-ai-key" className="mb-1 block text-sm font-medium text-gray-700">OpenAI 兼容 API Key</label>
                  <input
                    id="personal-ai-key"
                    autoComplete="off"
                    type="password"
                    value={apiKey}
                    onChange={(event) => setApiKey(event.target.value)}
                    placeholder="sk-..."
                    className="w-full rounded-lg border border-gray-300 px-3 py-2 outline-none transition-all focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
                <div>
                  <label htmlFor="personal-ai-base" className="mb-1 block text-sm font-medium text-gray-700">接口地址（Base URL）</label>
                  <input
                    id="personal-ai-base"
                    type="text"
                    value={apiBaseUrl}
                    onChange={(event) => setApiBaseUrl(event.target.value)}
                    placeholder="默认: https://api.openai.com/v1"
                    className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm outline-none transition-all focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
                <div>
                  <label htmlFor="personal-ai-model" className="mb-1 block text-sm font-medium text-gray-700">模型名称（Model）</label>
                  <input
                    id="personal-ai-model"
                    type="text"
                    value={apiModel}
                    onChange={(event) => setApiModel(event.target.value)}
                    placeholder="默认: gpt-4o"
                    className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm outline-none transition-all focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-gray-600">生图模型（可选）</label>
                  <input
                    type="text"
                    value={imageModel}
                    onChange={(event) => setImageModel(event.target.value)}
                    placeholder="例如 gpt-image-2；留空则不使用 AI 生图"
                    className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm outline-none transition-all focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500"
                  />
                  <p className="mt-1 text-[11px] leading-5 text-gray-400">智能配图里的场景图、封面图会用它生成插画（按张计费，使用上面的 Key 和接口地址）；留空或生成失败时改用本机信息图。</p>
                </div>
                <ApiConnectionTest apiKey={apiKey} baseUrl={apiBaseUrl} model={apiModel}/>
              </div>
            )}

            {settingsTab === 'cdn' && (
              <div className="mb-4 space-y-3">
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-gray-700">上传模式</label>
                  <div className="flex space-x-1 rounded-lg bg-gray-100 p-1">
                    {([
                      { key: 'base64' as UploadMode, label: 'Base64' },
                      { key: 'picgo' as UploadMode, label: 'PicGo' },
                      { key: 'github' as UploadMode, label: 'GitHub 直传' },
                      { key: 'custom' as UploadMode, label: '自定义接口' },
                    ]).map((mode) => (
                      <button
                        key={mode.key}
                        onClick={() => setUploadMode(mode.key)}
                        className={`flex-1 rounded-md py-1.5 text-xs font-medium transition-colors ${
                          uploadMode === mode.key
                            ? 'bg-white text-gray-800 shadow-sm'
                            : 'text-gray-500 hover:text-gray-700'
                        }`}
                      >
                        {mode.label}
                      </button>
                    ))}
                  </div>
                </div>

                {uploadMode === 'picgo' && <PicgoSettings value={picgoConfig} onChange={setPicgoConfig} />}
                {uploadMode === 'github' && <GithubSettings value={githubConfig} onChange={setGithubConfig} />}

                {uploadMode === 'custom' && (
                  <>
                    <div>
                      <label className="mb-1 block text-sm font-medium text-gray-700">
                        上传接口 URL <span className="text-red-400">*</span>
                      </label>
                      <input
                        type="text"
                        value={cdnUploadUrl}
                        onChange={(event) => setCdnUploadUrl(event.target.value)}
                        placeholder="https://upload.example.com/v1/image"
                        className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm outline-none transition-all focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-sm font-medium text-gray-700">图片字段名</label>
                      <input
                        type="text"
                        value={cdnFieldName}
                        onChange={(event) => setCdnFieldName(event.target.value)}
                        placeholder="file"
                        className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm outline-none transition-all focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-sm font-medium text-gray-700">额外请求头（JSON）</label>
                      <input
                        type="text"
                        value={cdnHeaders}
                        onChange={(event) => setCdnHeaders(event.target.value)}
                        placeholder='{"Authorization":"Bearer xxx"}'
                        className="w-full rounded-lg border border-gray-300 px-3 py-2 font-mono text-sm outline-none transition-all focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-sm font-medium text-gray-700">URL 提取路径</label>
                      <input
                        type="text"
                        value={cdnResponsePath}
                        onChange={(event) => setCdnResponsePath(event.target.value)}
                        placeholder="data.url"
                        className="w-full rounded-lg border border-gray-300 px-3 py-2 font-mono text-sm outline-none transition-all focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500"
                      />
                    </div>
                  </>
                )}

                {uploadMode === 'base64' && (
                  <div className="rounded-lg border border-amber-100 bg-amber-50 p-3">
                    <p className="text-xs text-amber-700">
                      Base64 模式无需任何上传配置，但会显著增大文章体积，粘贴到公众号后图片也不一定能显示。用 PicGo 或 GitHub 图床更稳妥。
                    </p>
                  </div>
                )}
              </div>
            )}

            <div className="mt-6 flex justify-end space-x-3">
              <button
                onClick={() => setShowSettings(false)}
                className="rounded-xl px-5 py-2.5 text-sm font-medium text-gray-600 transition-all hover:bg-gray-100/80 hover:text-gray-900"
              >
                取消
              </button>
              <button
                onClick={saveSettings}
                className="rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-medium text-white shadow-md transition-all hover:bg-emerald-700 hover:shadow-lg"
              >
                保存设置
              </button>
            </div>
          </div>
        </div>
      )}

      {showLibrary && (
        <ArticleLibraryPanel
          articles={library.articles}
          currentId={library.current?.id}
          error={library.error}
          onOpen={(id) => void openArticle(id)}
          onCreate={() => void createArticle()}
          onRename={(id, title) => void libraryAction(() => library.rename(id, title), '重命名失败')}
          onDuplicate={(id) => void libraryAction(async () => { await library.duplicate(id); pushToast('success', '已复制一份'); }, '复制失败')}
          onDelete={(id) => void deleteArticle(id)}
          onClose={() => setShowLibrary(false)}
        />
      )}
      {showDraftPush && (
        <WechatDraftModal
          title={library.title}
          meta={library.current?.meta ?? {}}
          images={imageSources(markdown)}
          report={publishReport}
          getPreviewElement={() => document.getElementById('wechat-article-preview')}
          onSaveMeta={(patch) => void library.updateMeta(patch).catch(() => undefined)}
          onClose={() => setShowDraftPush(false)}
        />
      )}
      {showHistory && (
        <VersionHistoryModal
          title={library.title}
          currentMarkdown={markdown}
          load={library.versions}
          onRestore={restoreVersion}
          onClose={() => setShowHistory(false)}
        />
      )}
      {showCheatsheet && <CheatsheetModal onClose={() => setShowCheatsheet(false)} />}
      {showFormatPreferences && (
        <FormatPreferenceModal
          value={formatPreferences}
          onChange={setFormatPreferences}
          customNote={formatCustomNote}
          onCustomNoteChange={setFormatCustomNote}
          onConfirm={() => void runAITypeset()}
          onClose={() => setShowFormatPreferences(false)}
        />
      )}
      {showWriterProfile && (
        <WriterProfileModal
          profile={writerProfile.profile}
          learning={writerProfile.learning}
          onRemember={(text) => writerProfile.remember(text)}
          onChanged={writerProfile.refresh}
          onClose={() => setShowWriterProfile(false)}
        />
      )}
      {showSkillCenter && (
        <SkillCenterModal
          skills={skillRunner.skills}
          runningId={skillRunner.runningId}
          startWithCreate={showSkillCenter === 'create'}
          onRun={(entry) => void skillRunner.runSkill(entry)}
          onSave={(draft, id) => {
            const entry = saveSkillDraft(draft, id);
            skillRunner.refresh();
            return entry;
          }}
          onExport={exportSkill}
          onImport={async (file) => {
            const entry = await importSkillFile(file);
            skillRunner.refresh();
            pushToast('success', `已导入「${entry.skill.displayName}」`, entry.output === 'rewrite' ? '运行后会先给你对比，确认才替换正文。' : '运行结果会在面板里展示。');
          }}
          onRemove={(entry) => {
            removeImportedSkill(entry.id);
            skillRunner.refresh();
          }}
          onSetOutput={(entry, output) => {
            setImportedSkillOutput(entry.id, output);
            skillRunner.refresh();
          }}
          onClose={() => setShowSkillCenter(false)}
        />
      )}
      {skillRunner.panelResult && (
        <SkillResultModal
          title={skillRunner.panelResult.entry.skill.displayName}
          output={skillRunner.panelResult.output}
          feedback={<ProfileFeedback placeholder="不满意？说一句你的偏好，下次会照做（例如：标题别用问句）" onSubmit={(text) => writerProfile.remember(text, `作者在看「${skillRunner.panelResult?.entry.skill.displayName}」的结果时说的`)} />}
          onInsert={handleInsertSkillSnippet}
          onClose={skillRunner.closePanel}
        />
      )}
      {pendingAiResult && (
        <AiResultReviewModal
          title={`确认「${pendingAiResult.label || 'AI 排版'}」结果`}
          feedback={<ProfileFeedback placeholder="哪里不满意？说一句你的偏好，下次会照做（例如：语气再随意一点）" onSubmit={(text) => writerProfile.remember(text, `作者在看「${pendingAiResult.label || 'AI 排版'}」的结果时说的`)} />}
          original={pendingAiResult.original}
          analysis={pendingAiResult.analysis}
          editedDuringRequest={markdown !== pendingAiResult.original}
          renderPreview={(previewMarkdown) => (
            <div className="w-full max-w-[677px] bg-white shadow-sm">
              <Preview
                elementId="ai-review-preview"
                markdown={previewMarkdown}
                theme={activeTheme}
                layoutStyle={activeLayoutStyle}
                imageStyle={activeImageStyle}
                emphasis={activeEmphasis}
                typography={activeTypography}
                componentStyle={activeComponentStyle}
                linkFootnotes={linkFootnotes}
              />
            </div>
          )}
          onAccept={handleAcceptAiResult}
          onDiscard={() => {
            setPendingAiResult(null);
            pushToast('info', '已放弃 AI 排版结果', '正文保持不变。');
          }}
        />
      )}

      {illustration.plan && (
        <IllustrationPlanModal
          plan={illustration.plan}
          selectedIds={illustration.selectedIds}
          isSubmitting={illustration.isApplying}
          aiImageEnabled={Boolean(imageModel.trim() && apiKey.trim())}
          onToggle={illustration.toggleItem}
          onConfirm={illustration.applyPlan}
          onClose={illustration.closePlan}
        />
      )}
      {illustration.lastJob && (
        <IllustrationJobPanel job={illustration.lastJob} onClose={illustration.closeLastJob} />
      )}
      {showImageExportPanel && (
        <ImageExportPanel
          elementId="wechat-article-preview"
          markdown={markdown}
          onClose={() => setShowImageExportPanel(false)}
        />
      )}
    </div>
  );
}

export default TypesetterView;
