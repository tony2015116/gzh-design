import { errorMessage } from '../core/errors';
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import {
  BookUser,
  ChevronDown,
  ChevronUp,
  Bot,
  Images,
  ImageDown,
  ClipboardCopy,
  Layers,
  Share,
  FileDown,
  FileText,
  Monitor,
  Moon,
  Sun,
  Pencil,
  Plus,
  Puzzle,
  Send,
  Smartphone,
  Sparkles,
  Wand2,
  ImagePlus,
  PenLine,
  Eye,
} from 'lucide-react';

import { buildAgentTypesetExtra, buildAgentTypesetPrompt, getAITypesetMarkdown } from '../ai/formatter';
import { WorkbenchShell } from '../components/workbench/WorkbenchShell';
import { SettingsDialog } from './workbench/SettingsDialog';
import { useWorkbenchSettings } from './workbench/useWorkbenchSettings';
import { defaultMarkdown } from './workbench/defaultMarkdown';
import { useStyleSchemes } from './workbench/useStyleSchemes';
import { DENSITY_KEY, LINE_NUMBERS_KEY, SIDEBAR_KEY, usePersistedChoice } from './workbench/usePersistedChoice';
import { DEFAULT_DENSITY, DENSITIES, DENSITY_IDS, applyDensity } from '../core/density';
import { useToasts } from './workbench/useToasts';
import { usePicgoSync } from '../features/images/usePicgoSync';
import { ArticleImages } from '../features/images/ArticleImages';
import { ThemeDots } from '../features/studio/ThemeDots';
import { GalleryPanel } from '../features/gallery/GalleryPanel';
import { ImportArticleModal, type PendingArticleImport } from '../components/ui/ImportArticleModal';
import { ImportUrlDialog } from '../features/import/ImportUrlDialog';
import { SniffSchemeDialog } from '../features/import/SniffSchemeDialog';
import { sniffScheme, type SniffResult } from '../features/import/schemeSniff';
import { CommandPalette } from '../features/commands/CommandPalette';
import type { Command } from '../features/commands/commands';
import { shortcutHint, useShortcuts } from '../features/commands/shortcuts';
import { STYLE_SCHEMES } from '../core/styleScheme';
import { KeyFactList } from '../features/agent/KeyFactList';
import type { ReviewKeyChange } from '../components/editor/keyFactReview';
import { analyzeAgentEdit, analyzeAiTypesetOutput } from '../ai/aiOutputCheck';
import { clearPendingReview, getPendingReview, pendingReviewCounts, savePendingReview } from '../features/agent/pendingReviews';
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
  cacheReplace,
  type UndoSnapshot,
} from '../services/draftStorage';
import { Preview } from '../components/preview/Preview';
import { createScrollSync, type ScrollSyncController } from '../features/layout/scrollSync';
import { PREVIEW_ERROR_ATTR, waitForPreviewSettled } from '../components/preview/previewSync';
import { buildWechatCopyRoot, copyWechatArticle } from '../core/wechatExport';
import { BY_DESIGN_WARNINGS } from '../core/wechatCompat';
import { getLocalImagesBridge, inlineLocalImages, localNameOfSrc } from '../features/images/localImages';
import { PicgoOfflineDialog } from '../features/images/PicgoOfflineDialog';
import { PicgoOfflineError, defaultHostDeps, hostLocalImages, localImageNamesIn, replaceLocalRefs, type HostResult } from '../services/hostedLinks';
import { getWorkspace, switchWorkspace } from '../features/workspace/workspaceLibrary';
import { CheatsheetModal } from '../components/ui/CheatsheetModal';
import { HeaderMenu } from '../components/ui/HeaderMenu';
import { previewMinWidth, useSplitPane } from '../features/layout/splitPane';
import { useToolbarFit } from '../features/layout/useToolbarFit';
import { useArticleStyleBinding } from './workbench/useArticleStyleBinding';
import { ApplyStyleDialog } from '../features/library/ApplyStyleDialog';
import { articleStyleLabel, takeArticleStyleTip } from '../features/library/articleStyle';
import { PreviewDarkLayer } from '../features/preview/PreviewDarkLayer';
import { loadPreviewDark, savePreviewDark } from '../features/preview/previewDark';
import { PhoneFrame } from '../features/preview/PhoneFrame';
import { useArticleLibrary } from '../features/library/useArticleLibrary';
import { LibrarySidebar } from '../features/library/LibrarySidebar';
import { useLibraryFolders } from '../features/library/useLibraryFolders';
import { VersionHistoryModal } from '../features/library/VersionHistoryModal';
import type { Article, ArticleVersion } from '../features/library/libraryModel';
import { PublishCheck } from '../features/publish/PublishCheck';
import { blockingIssues, imageSources, runPublishChecks } from '../features/publish/publishChecks';
import { WechatDraftModal } from '../features/publish/WechatDraftModal';
import { DraftBoxModal } from '../features/publish/DraftBoxModal';
import { FitToWidth } from '../features/preview/FitToWidth';
import { AgentPanel } from '../features/agent/AgentPanel';
import { getAgentBridge } from '../features/agent/agentBridge';
import type { SkillSource } from '../features/agent/agentGuide';
import { IllustrationJobPanel } from '../components/ui/IllustrationJobPanel';
import { IllustrationPlanModal } from '../components/ui/IllustrationPlanModal';
import { useIllustration } from '../features/illustration/useIllustration';
import { useSkills } from '../features/skills/useSkills';
import { useWriterProfile } from '../features/profile/useWriterProfile';
import { WriterProfileModal } from '../components/ui/WriterProfileModal';
import { ProfileFeedback } from '../components/ui/ProfileFeedback';
import { clearLearningBaseline, loadProfile, saveProfileContent, setLearningBaseline } from '../profile/writerProfile';
import { SkillCenterModal } from '../components/ui/SkillCenterModal';
import { SkillResultModal } from '../components/ui/SkillResultModal';
import { importGithubSkills, updateGithubSkill } from '../skills/githubSkill';
import { importLocalSkills, isLocalOrigin, updateLocalSkill } from '../skills/localSkill';
import { getSkillSource, importSkillFile, removeImportedSkill, saveSkillDraft } from '../skills/registry';
import { removeSkillFiles } from '../skills/skillFiles';
import { markdownFileName } from '../features/library/libraryModel';
import { ImageExportPanel } from '../components/ui/ImageExportPanel';
import { ToastStack } from '../components/ui/ToastStack';
import { LayoutPicker } from '../components/ui/LayoutPicker';
import { applyLayout, loadCustomLayouts, loadHiddenLayouts } from '../core/customLayouts';
import { TypographyControl } from '../components/ui/TypographyControl';
import { ComponentStyleControl } from '../components/ui/ComponentStyleControl';
import { StyleSchemeControl } from '../components/ui/StyleSchemeControl';
import { Editor, type EditorHandle } from '../components/editor/Editor';
import { EditorToolbar } from '../components/editor/EditorToolbar';
import { IMAGE_STYLES, LAYOUT_STYLES } from '../core/style';
import { createCustomStyleScheme, type StyleScheme } from '../core/styleScheme';
import { ThemeStudio } from '../features/studio/ThemeStudio';
import { PreviewPicker } from '../features/studio/PreviewPicker';
import type { StudioValue } from '../features/studio/studioFields';
import { SECTION_TITLES, type StudioSectionId } from '../core/elementStyle';
import { DEFAULT_THEME, THEMES, getTheme } from '../core/theme';
import { saveFile } from '../services/saveFile';
import { confirmDialog } from '../components/ui/confirm';


const FORMAT_PREFERENCES_STORAGE_KEY = 'ai_format_preferences';
const LINK_FOOTNOTES_KEY = 'gzh_link_footnotes';

/** 预览区工具条放不下时逐级收起：先藏分组名，再只留图标，最后折成两行（实际量，见 useToolbarFit） */
const STYLE_BAR_LEVELS = ['is-compact', 'is-tight', 'is-wrap'];
const FORMAT_CUSTOM_NOTE_STORAGE_KEY = 'ai_format_custom_note';
/** 窄屏（和 library-sidebar.css 的断点一致）：文章栏浮在编辑区上 */
const isNarrowScreen = () => typeof window !== 'undefined' && window.matchMedia?.('(max-width: 1100px)').matches;

function TypesetterView() {
  const [markdown, setMarkdownState] = useState(() => loadDraft() ?? defaultMarkdown);
  const latestMarkdown=useRef(markdown);
  const setMarkdown=useCallback((value:string)=>{latestMarkdown.current=value;setMarkdownState(value);},[]);
  const getLatestMarkdown = useCallback(() => latestMarkdown.current, []);
  // 工作区里的文件在外面被改了：把硬盘上的载入编辑器（不滚动、不清撤销）
  const loadExternal = useCallback((article: Article) => { setMarkdown(article.markdown); saveDraft(article.markdown); }, [setMarkdown]);
  const library = useArticleLibrary({ getMarkdown: getLatestMarkdown, onExternalChange: loadExternal });
  const folderState = useLibraryFolders();
  const workspace = getWorkspace();
  const [sidebarPref, setSidebarPref] = usePersistedChoice(SIDEBAR_KEY, ['open', 'closed'] as const, 'open');
  const [sidebarOpen, setSidebarOpenState] = useState(() => sidebarPref === 'open' && !isNarrowScreen());
  const setSidebarOpen = (open: boolean) => {
    setSidebarOpenState(open);
    if (!isNarrowScreen()) setSidebarPref(open ? 'open' : 'closed');
  };
  /** 窄屏时文章栏浮在编辑区上，打开一篇文章后自动收起 */
  const closeSidebarIfOverlay = () => { if (isNarrowScreen()) setSidebarOpenState(false); };
  // 「从链接导入」：编辑区的「链接」导入到当前文章；文章栏的导入新建一篇放进指定文件夹
  const [urlImportTarget, setUrlImportTarget] = useState<{ folderId?: string } | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [showDraftPush, setShowDraftPush] = useState(false);
  const [showDraftBox, setShowDraftBox] = useState(false);
  /** 从推送窗口去「设置 → 公众号」填凭据：设置关掉后回到推送窗口（同火星编辑器） */
  const [returnToPush, setReturnToPush] = useState(false);
  const [showGallery, setShowGallery] = useState(false);
  const [showAgent, setShowAgent] = useState(false);
  const [agentSkillRequest, setAgentSkillRequest] = useState<{ id: string; nonce: number } | null>(null);
  const [draftSaveState, setDraftSaveState] = useState<'saving' | 'saved' | 'error'>('saving');
  const [previewWidth, setPreviewWidth] = useState<375 | 677>(375);
  // 预览深色模式：看读者开了微信深色模式时的样子（只是预览，复制、推送的还是原来的）
  const [previewDark, setPreviewDarkState] = useState(loadPreviewDark);
  const setPreviewDark = (value: boolean) => { setPreviewDarkState(value); savePreviewDark(value); };
  const wideBodyRef = useRef<HTMLDivElement>(null);
  const splitPane = useSplitPane(previewMinWidth(previewWidth));
  const styleBarRef = useToolbarFit<HTMLDivElement>(STYLE_BAR_LEVELS);
  const [linkFootnotes, setLinkFootnotesState] = useState(() => {
    try { return localStorage.getItem(LINK_FOOTNOTES_KEY) !== 'off'; } catch { return true; }
  });
  const setLinkFootnotes = (value: boolean) => {
    setLinkFootnotesState(value);
    try { localStorage.setItem(LINK_FOOTNOTES_KEY, value ? 'on' : 'off'); } catch { /* 只在本次生效 */ }
  };
  const [undoSnapshot, setUndoSnapshot] = useState<UndoSnapshot | null>(()=>loadUndoSnapshot());
  const [pendingImport, setPendingImport] = useState<PendingArticleImport | null>(null);
  const [showUrlImport, setShowUrlImport] = useState(false);
  const [showSniff, setShowSniff] = useState(false);
  const [showPalette, setShowPalette] = useState(false);
  const [importError, setImportError] = useState('');
  const [pendingAiResult, setPendingAiResult] = useState<{
    original: string;
    analysis: AiOutputAnalysis;
    /** 结果来源，用于标题、撤销记录和提示；缺省为 AI 排版 */
    label?: string;
    /** 采用 / 放弃之后告诉发起方（Agent 面板） */
    done?: (accepted: boolean) => void;
  } | null>(null);
  const [showSkillCenter, setShowSkillCenter] = useState<false | 'list' | 'create'>(false);
  /** 在编辑器里逐处审阅 Agent 的改动：original 是改之前的正文 */
  const hasAgent = Boolean(getAgentBridge());
  const [agentReview, setAgentReview] = useState<{ original: string; warnings: string[]; done: (accepted: boolean) => void } | null>(null);
  const [reviewLeft, setReviewLeft] = useState(0);
  const [keyChanges, setKeyChanges] = useState<ReviewKeyChange[]>([]);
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
  const settings = useWorkbenchSettings();
  const { apiKey, apiBaseUrl, apiModel, imageModel, setShowSettings } = settings;
  const [showCheatsheet, setShowCheatsheet] = useState(false);
  const { toastItems, dismissToast, pushToast } = useToasts();
  const {
    applySelection,
    activeStyleScheme,
    currentStyleSelection,
    editingDirty,
    editingScheme,
    handleApplyStyleScheme,
    handleCreateCustomStyleScheme,
    handleDeleteCustomStyleScheme,
    handleDuplicateStyleScheme,
    handleEditCustomStyleScheme,
    handleEditFeaturedStyleScheme,
    handleExportCustomStyleSchemes,
    handleImportCustomStyleSchemes,
    handleLayoutSelect,
    handleMoveCustomStyleScheme,
    handleResetEditingStyleScheme,
    handleSaveAsStyleScheme,
    handleSaveEditingStyleScheme,
    handleThemeSelect,
    updateCustomStyleSchemes,
    activeComponentStyle,
    setActiveComponentStyle,
    activeEmphasis,
    setActiveEmphasis,
    activeImageStyle,
    setActiveImageStyle,
    activeLayoutStyle,
    activeTheme,
    activeTypography,
    setActiveTypography,
    activeElementStyle,
    customStyleSchemes,
    editingSchemeId,
    setEditingSchemeId,
  } = useStyleSchemes(pushToast);


  const [density, setDensity] = usePersistedChoice(DENSITY_KEY, DENSITY_IDS, DEFAULT_DENSITY);
  const [lineNumberPref, setLineNumberPref] = usePersistedChoice(LINE_NUMBERS_KEY, ['on', 'off'] as const, 'on');
  const showLineNumbers = lineNumberPref === 'on';
  // 预览、复制、导出用的都是套上密度之后的数值；面板里显示的仍是基准值
  const renderTypography = useMemo(() => applyDensity(activeTypography, density), [activeTypography, density]);

  // 「自己调」：固定在最右侧；打开时记下当时的样子（判断改了什么、还原都以它为准）
  const [studio, setStudio] = useState<{ origin: StudioValue; startId?: string; sidebarWasOpen: boolean } | null>(null);
  const [studioPick, setStudioPick] = useState<{ section: StudioSectionId; at: number } | null>(null);
  const [pickHover, setPickHover] = useState<StudioSectionId | null>(null);
  const studioValue: StudioValue = { selection: currentStyleSelection, density, linkFootnotes };
  const applyStudioValue = (next: StudioValue) => {
    applySelection(next.selection);
    if (next.density !== density) setDensity(next.density);
    if (next.linkFootnotes !== linkFootnotes) setLinkFootnotes(next.linkFootnotes);
  };
  const openStudio = (section?: StudioSectionId) => {
    // 「自己调」和 Agent、图库占同一个位置
    setShowAgent(false);
    setShowGallery(false);
    if (!studio) {
      setStudio({ origin: studioValue, startId: editingScheme?.id ?? activeStyleScheme?.id, sidebarWasOpen: sidebarOpen });
      // 三栏（编辑、预览、自己调）已经很挤，先收起文章栏，关掉自己调时再放回来
      if (sidebarOpen) setSidebarOpenState(false);
    }
    if (section) setStudioPick({ section, at: Date.now() });
  };
  const closeStudio = () => {
    if (studio?.sidebarWasOpen) setSidebarOpenState(true);
    setStudio(null);
    setStudioPick(null);
  };

  // 排版跟着文章存：打开哪篇就是哪篇的排版；新建的文章沿用当前这套
  const [showApplyStyle, setShowApplyStyle] = useState(false);
  useArticleStyleBinding({
    library,
    value: studioValue,
    apply: applyStudioValue,
    onBound: (style, changed) => {
      if (!changed) return;
      // 「自己调」和「编辑方案」都是对着上一篇的排版开的，换了文章就收起来
      if (studio) closeStudio();
      setEditingSchemeId(null);
      if (takeArticleStyleTip()) pushToast('info', `已换成这篇的排版：${articleStyleLabel(style)}`, '现在每篇文章记住自己的排版，切换文章会跟着换。');
    },
  });
  const applyStyleToArticles = (ids: string[]) => libraryAction(async () => {
    for (const id of ids) await library.setArticleStyle(id, studioValue);
    setShowApplyStyle(false);
    pushToast('success', `已应用到 ${ids.length} 篇文章`, articleStyleLabel(studioValue));
  }, '应用排版失败');
  /** 图库和 Agent 一样固定在最右侧；和「自己调」占同一个位置 */
  const toggleGallery = () => {
    if (!showGallery && studio) closeStudio();
    setShowGallery(!showGallery);
  };
  const toggleAgent = () => {
    if (!showAgent && studio) closeStudio();
    setShowAgent(!showAgent);
  };
  const handleStudioPick = useCallback((section: StudioSectionId) => setStudioPick({ section, at: Date.now() }), []);
  const startStudioFrom = (scheme: StyleScheme) => {
    applySelection(scheme);
    setEditingSchemeId(scheme.custom ? scheme.id : null);
    setStudio((current) => current && { ...current, startId: scheme.id, origin: { selection: { ...scheme }, density, linkFootnotes } });
  };
  const rebaseStudio = (startId?: string) => setStudio((current) => current && { ...current, origin: studioValue, ...(startId ? { startId } : {}) });

  const [showImageExportPanel, setShowImageExportPanel] = useState(false);
  const editorRef = useRef<EditorHandle>(null);
  const previewScrollRef = useRef<HTMLDivElement>(null);
  // 按源码行对齐的双向滚动同步；控制器只读 ref，不经过 React state
  const scrollSyncRef = useRef<ScrollSyncController | null>(null);
  if (!scrollSyncRef.current) {
    scrollSyncRef.current = createScrollSync(() => editorRef.current, () => previewScrollRef.current);
  }
  // 草稿自动保存：停止输入 800ms 后写入本地；存储写满时只提醒一次
  useEffect(()=>{
    const flush=()=>saveDraft(latestMarkdown.current);
    const beforeUnload=(event:BeforeUnloadEvent)=>{if(!flush()){event.preventDefault();event.returnValue='';}};
    window.addEventListener('beforeunload',beforeUnload);window.addEventListener('pagehide',flush);
    return()=>{window.removeEventListener('beforeunload',beforeUnload);window.removeEventListener('pagehide',flush);flush();};
  },[]);
  const draftSaveFailedRef = useRef(false);
  const hasLibraryRef = useRef(false);
  hasLibraryRef.current = Boolean(library.current);
  useEffect(() => {
    setDraftSaveState('saving');
    const timer = window.setTimeout(() => {
      // 草稿只是缓存，正文以文章库（工作区的 .md / 本机数据库）为准：缓存写满了但有文章库接着存，就不算失败
      const ok = saveDraft(markdown) || hasLibraryRef.current;
      setDraftSaveState(ok ? 'saved' : 'error');
      if (!ok && !draftSaveFailedRef.current) {
        draftSaveFailedRef.current = true;
        pushToast('error', '草稿自动保存失败', '浏览器本地存储已满。正文里如果还有旧的 Base64 图片，可以在「文章图片」里一键传到 PicGo 图床。');
      } else if (ok) {
        draftSaveFailedRef.current = false;
      }
    }, 800);
    return () => window.clearTimeout(timer);
  }, [markdown, pushToast]);

  // 停止输入后把正文同步进文章库（并按规则存历史版本）
  const { scheduleSync } = library;
  useEffect(() => { scheduleSync(); }, [markdown, scheduleSync]);

  // PicGo 没开时存到本机 images/ 的配图：PicGo 能用了自动传上去、换成图床链接
  const applyPicgoSync = useCallback((next: string) => setMarkdown(next), [setMarkdown]);
  usePicgoSync({ markdown, getLatest: getLatestMarkdown, apply: applyPicgoSync, notify: pushToast });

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
  const jumpToLine = (line: number) => editorRef.current?.selectLine(line);

  /** 打开文章库里的另一篇：换正文，撤销记录和 AI 学习基线都只属于上一篇 */
  const showArticle = (article: Article) => {
    setMarkdown(article.markdown);
    saveDraft(article.markdown);
    setUndoSnapshot(null);
    saveUndoSnapshot(null);
    clearLearningBaseline();
    setPendingAiResult(null);
    editorRef.current?.scrollToTop();
    previewScrollRef.current?.scrollTo({ top: 0 });
  };
  const libraryAction = async (action: () => Promise<void>, failure: string) => {
    try { await action(); }
    catch (e) { pushToast('error', failure, e instanceof Error ? e.message : String(e)); }
  };
  const openArticle = (id: string) => libraryAction(async () => {
    const article = await library.switchTo(id);
    if (article) showArticle(article);
    closeSidebarIfOverlay();
  }, '打开文章失败');
  const createArticle = (folderId?: string) => libraryAction(async () => {
    showArticle(await library.create(undefined, folderId));
    if (folderId) folderState.setExpanded(folderId, true);
    closeSidebarIfOverlay();
    window.setTimeout(() => {
      editorRef.current?.select(2, 5);
    }, 50);
  }, '新建文章失败');
  /**
   * 删除先「藏起来」6 秒，提示条上可以撤销；6 秒后才真正删。
   * 删的是当前文章时先切到另一篇；只剩这一篇时没有别的可切，照旧立即删除。
   * 6 秒内关掉应用，文章不会被删（宁可留着也不误删）。
   */
  const [hiddenArticleIds, setHiddenArticleIds] = useState<string[]>([]);
  /** 窄屏时显示哪一栏 */
  const [narrowPane, setNarrowPane] = useState<'edit' | 'preview'>('edit');
  const deleteTimers = useRef(new Map<string, number>());
  useEffect(() => () => { deleteTimers.current.forEach((timer) => window.clearTimeout(timer)); }, []);
  const visibleArticles = useMemo(
    () => (hiddenArticleIds.length ? library.articles.filter((article) => !hiddenArticleIds.includes(article.id)) : library.articles),
    [library.articles, hiddenArticleIds],
  );
  const deleteArticle = (id: string) => libraryAction(async () => {
    const title = library.articles.find((article) => article.id === id)?.title ?? '';
    if (id === library.current?.id) {
      const other = visibleArticles.find((article) => article.id !== id);
      if (!other) {
        const next = await library.remove(id);
        if (next) showArticle(next);
        pushToast('success', '文章已删除');
        return;
      }
      const article = await library.switchTo(other.id);
      if (article) showArticle(article);
    }
    const unhide = () => setHiddenArticleIds((current) => current.filter((item) => item !== id));
    setHiddenArticleIds((current) => [...current, id]);
    deleteTimers.current.set(id, window.setTimeout(() => {
      deleteTimers.current.delete(id);
      void libraryAction(async () => {
        const next = await library.remove(id);
        if (next) showArticle(next);
      }, '删除失败').finally(unhide);
    }, 6000));
    pushToast('success', title ? `「${title}」已删除` : '文章已删除', undefined, {
      duration: 6000,
      action: {
        label: '撤销',
        run: () => {
          window.clearTimeout(deleteTimers.current.get(id));
          deleteTimers.current.delete(id);
          unhide();
        },
      },
    });
  }, '删除失败');
  const restoreVersion = (version: ArticleVersion) => {
    replaceMarkdownWithUndo(version.markdown, '恢复历史版本');
    setShowHistory(false);
    pushToast('success', '已恢复到这个版本', '恢复前的内容也存成了一个版本；按 Ctrl+K 搜「撤销」可以恢复。');
  };

  /** 整篇替换正文前先留一份快照，之后可以在命令面板（Ctrl+K）里撤销 */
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
  // 「AI 助手」里的 Skill 和文风，Agent 每轮都带上
  const agentSkills: SkillSource[] = skillRunner.skills.map((entry) => ({
    id: entry.id,
    name: entry.skill.name,
    displayName: entry.skill.displayName,
    description: entry.skill.description,
    body: entry.skill.body,
    output: entry.output,
    references: entry.references,
    origin: entry.origin,
  }));
  /** 桌面版的 Skill 一律交给 Agent（本机的 Claude Code / Codex）去跑：脚本、资料都能用，改文章也先看对比；网页版没有 Agent，才用个人 API */
  const runSkillEntry = (entry: (typeof skillRunner.skills)[number]) => {
    if (getAgentBridge()) {
      if (!showAgent && studio) closeStudio();
      setShowAgent(true);
      setAgentSkillRequest({ id: entry.id, nonce: Date.now() });
      return;
    }
    void skillRunner.runSkill(entry);
  };
  const skillMenuItems = skillRunner.skills.length
    ? skillRunner.skills.map((entry) => ({
      key: `skill-${entry.id}`,
      label: skillRunner.runningId === entry.id ? `${entry.skill.displayName}（运行中…）` : entry.skill.displayName,
      hint: entry.skill.description && entry.skill.description !== entry.skill.displayName ? entry.skill.description : '',
      icon: <Puzzle className={`mr-2.5 h-4 w-4 text-emerald-600 ${skillRunner.runningId === entry.id ? 'animate-pulse' : ''}`} />,
      disabled: skillRunner.runningId !== null,
      onSelect: () => runSkillEntry(entry),
    }))
    : [];
  const exportSkill = (entry: { id: string; skill: { displayName: string } }) => {
    const source = getSkillSource(entry.id);
    if (!source) return;
    void saveFile(source, markdownFileName(`${entry.skill.displayName}.SKILL`), 'text/markdown;charset=utf-8');
  };
  const handleInsertSkillSnippet = (text: string, position: 'start' | 'end') => {
    const current = latestMarkdown.current.trim();
    const next = position === 'start' ? `${text.trim()}\n\n${current}` : `${current}\n\n${text.trim()}`;
    replaceMarkdownWithUndo(next, '插入 Skill 内容');
    pushToast('success', position === 'start' ? '已插到正文开头' : '已插到正文末尾', '如需恢复，按 Ctrl+K 搜「撤销」可以恢复。');
  };

  const handleUndoReplace = () => {
    if (!undoSnapshot) return;
    clearLearningBaseline();
    // 撤销本身也可以再撤销回来
    const reverse: UndoSnapshot = { label: `撤销「${undoSnapshot.label}」`, markdown:latestMarkdown.current, savedAt: Date.now() };
    cacheReplace(undoSnapshot.markdown, reverse);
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
    cacheReplace(next, snapshot);
    recordUndo(snapshot);
    setMarkdown(next);
    setPendingImport(null);
    if (sourceKind === 'markdown' || sourceKind === 'url') {
      pushToast('success', sourceKind === 'url' ? '网页文章已导入' : 'Markdown 文件已导入', title);
    } else {
      pushToast(
        'info',
        "纯文本已导入，建议先用 AI 排版",
        `${title}：点顶部「AI 助手 → AI 一键排版」补上标题层级和重点。`,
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

  useEffect(() => () => scrollSyncRef.current?.dispose(), []);


  const handleEditorScroll = () => scrollSyncRef.current?.onEditorScroll();
  const handlePreviewScroll = () => scrollSyncRef.current?.onPreviewScroll();

  const openWechatSettings = (backToPush: boolean) => {
    setShowDraftPush(false);
    setReturnToPush(backToPush);
    settings.setSettingsTab('wechat');
    settings.setShowSettings(true);
  };
  useEffect(() => {
    if (returnToPush && !settings.showSettings) {
      setReturnToPush(false);
      setShowDraftPush(true);
    }
  }, [returnToPush, settings.showSettings]);

  /** 读出来的排版存成「我的方案」并套用（从文章生成方案、从链接导入时顺带扒都用这个） */
  const saveSniffedScheme = (result: SniffResult) => {
    const selection = result.selection;
    const scheme = createCustomStyleScheme(`仿·${result.title.slice(0, 14)}`, selection, {
      paper: selection.layoutId === 'dark' ? '#0F172A' : '#FFFFFF',
      ink: selection.layoutId === 'dark' ? '#E2E8F0' : '#1F2937',
      accent: (getTheme(selection.themeId) || DEFAULT_THEME).primary,
      soft: selection.emphasis.color,
    });
    scheme.description = '从公众号文章读出的排版';
    updateCustomStyleSchemes((current) => [scheme, ...current]);
    handleApplyStyleScheme(scheme);
    return scheme;
  };

  /** 「本机图片传到图床」的结果，分点说清楚 */
  const hostedSummary = (result: HostResult, scope: string) => {
    const total = result.uploaded + result.reused;
    const lines: string[] = [];
    if (total) lines.push(`· 本机图片 ${total} 张：${[result.uploaded ? `新传 ${result.uploaded} 张` : '', result.reused ? `以前传过的 ${result.reused} 张直接用` : ''].filter(Boolean).join('，')}`);
    if (result.failed.length) lines.push(`· 有 ${result.failed.length} 张没传上去：${result.failed[0].reason}`);
    lines.push(`· 只换了${scope}，你的正文还是本机图片`);
    return lines;
  };

  /** 复制 / 导出 Markdown（图床链接）：本机图片先传到 PicGo，给出去的那份里全是图床链接，正文不改 */
  const exportHostedMarkdown = async (target: 'copy' | 'file', options: { force?: boolean } = {}) => {
    const source = latestMarkdown.current;
    const names = getLocalImagesBridge() ? localImageNamesIn(source) : [];
    let output = source;
    let lines: string[] = [];
    if (names.length && !options.force) {
      try {
        const result = await hostLocalImages(names, defaultHostDeps());
        output = replaceLocalRefs(source, result.links);
        lines = hostedSummary(result, '导出的这份');
      } catch (error) {
        if (error instanceof PicgoOfflineError) { setPicgoPrompt({ kind: 'markdown', count: error.pending, target }); return; }
        pushToast('error', '图片没传上去', error instanceof Error ? error.message : String(error));
        return;
      }
    }
    const left = localImageNamesIn(output).length;
    if (left && options.force) lines = [`· 还有 ${left} 张是本机路径（PicGo 没连上）`, '· 打开 PicGo 后再导出一次就会换成图床链接'];
    if (target === 'copy') {
      try { await navigator.clipboard.writeText(output); } catch { pushToast('error', '复制失败', '请重试，或检查剪贴板权限。'); return; }
      pushToast(left ? 'info' : 'success', '已复制 Markdown（图床链接）', lines.join('\n') || '· 正文里没有本机图片，原样复制');
    } else {
      const saved = await saveFile(output, markdownFileName(library.current?.title || '文章'), 'text/markdown;charset=utf-8');
      if (saved === 'cancelled') return;
      pushToast(left ? 'info' : 'success', '已导出 Markdown（图床链接）', lines.join('\n') || '· 正文里没有本机图片，原样导出');
    }
  };

  // 复制、导出图床版时 PicGo 不在线：问用户怎么办
  const [picgoPrompt, setPicgoPrompt] = useState<{ kind: 'copy' | 'markdown'; count: number; target?: 'copy' | 'file' } | null>(null);

  const handleCopy = async (options: { force?: boolean } = {}) => {
    // 任何一步意外出错都要告诉用户：调用方是 void handleCopy()，异常不提示的话，用户会以为剪贴板里是新内容
    try {
      await copyToWechat(options);
    } catch (error) {
      console.error('[复制到公众号]', error);
      pushToast('error', '复制没有完成', `${error instanceof Error ? error.message : String(error)}\n剪贴板里还是之前的内容，请重试；仍不行可以改用「推送到公众号草稿箱」。`);
    }
  };

  const copyToWechat = async (options: { force?: boolean }) => {
    const element = document.getElementById('wechat-article-preview');
    if (!element) {
      if (document.querySelector(`[${PREVIEW_ERROR_ATTR}]`)) pushToast('error', '预览出错了，先不复制', '预览区有一部分没能渲染出来，按提示修正正文后再复制。');
      else pushToast('info', '请先打开公众号预览', '切换到公众号预览后，再复制排版内容。');
      return;
    }
    if (!latestMarkdown.current.trim()) {
      pushToast('info', '正文是空的', '先在左边写点内容，再复制到公众号。');
      return;
    }
    await waitForPreviewSettled(element);
    if (!element.textContent?.trim() && !element.querySelector('img')) {
      pushToast('info', '预览里没有可复制的内容', '正文可能只有注释或被过滤掉的 HTML，检查一下左边的内容。');
      return;
    }
    const built = buildWechatCopyRoot(element);
    const { root } = built;
    let { issues } = built;
    // 本机 images/ 里的图：先传到 PicGo，只换复制出去的这份（正文不改）
    let hosted: HostResult | null = null;
    const images = [...root.querySelectorAll<HTMLImageElement>('img')];
    const localNames = images.map((image) => localNameOfSrc(image.getAttribute('src') || '')).filter((name): name is string => Boolean(name));
    if (localNames.length && getLocalImagesBridge() && !options.force) {
      try {
        hosted = await hostLocalImages(localNames, defaultHostDeps());
      } catch (error) {
        if (error instanceof PicgoOfflineError) { setPicgoPrompt({ kind: 'copy', count: error.pending }); return; }
        throw error;
      }
      for (const image of images) {
        const name = localNameOfSrc(image.getAttribute('src') || '');
        if (name && hosted.links[name]) { image.setAttribute('src', hosted.links[name]); image.removeAttribute('srcset'); }
      }
    }
    // 没传上去的（或者选了「仍然复制」）：换成内嵌图片，至少粘贴到别处看得到
    const local = await inlineLocalImages(root);
    const stillLocal = images.some((image) => localNameOfSrc(image.getAttribute('src') || ''));
    if (!stillLocal && !local.failed) issues = issues.filter((issue) => issue.rule !== 'local-image-source');
    const hostLines = hosted ? hostedSummary(hosted, '复制出去的内容') : [];
    if (issues.length) console.warn('[公众号兼容检查]', issues);
    const method = await copyWechatArticle(root);
    if (method === 'failed') {
      pushToast('error', '复制失败', '剪贴板没有写进去，请重试或检查剪贴板权限。\n也可以改用「推送到公众号草稿箱」，不经过剪贴板。');
      return;
    }
    if (method === 'text') {
      pushToast('info', '只复制了纯文本', '这个环境没能写入富文本，粘到公众号会没有排版样式。\n可以改用「推送到公众号草稿箱」，或换 Chrome / Edge 打开网页版再复制。');
      return;
    }
    const important = issues.filter(issue => issue.level === 'error' || issue.rule.endsWith('-image-source'));
    // 用户自己内容里的兼容提示（手写 HTML、半角标点等）；内置样式按设计用到的写法不打扰
    const hints = issues.filter(issue => issue.level === 'warning' && !issue.rule.endsWith('-image-source') && !BY_DESIGN_WARNINGS.has(issue.rule));
    const hintLine = hints.length ? [`另有 ${hints.length} 条小提示：${hints[0].message}`] : [];
    if (hostLines.length && !important.length) pushToast(hosted?.failed.length ? 'info' : 'success', '已复制正文', [...hostLines, ...hintLine].join('\n'));
    else if (important.length) pushToast('info', '已复制，请核对内容', [important.slice(0, 2).map(issue => issue.message).join('；'), ...hostLines, ...hintLine].join('\n'));
    else if (blockingIssues(publishReport).length) {
      const pending = blockingIssues(publishReport);
      pushToast('info', `已复制，发布前还有 ${pending.length} 项要看一下`, [pending.slice(0, 2).map((issue) => issue.title).join('；') + '。点编辑区右上角查看。', ...hintLine].join('\n'));
    }
    else if (hintLine.length) pushToast('success', '复制成功', ['公众号富文本已复制到剪贴板。', ...hintLine].join('\n'));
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

  /** AI 写作面板里点的「AI 一键排版」：排版偏好确认后交给 Agent，结果在编辑器里逐处审阅 */
  // false = 不经 Agent；{ skillId } = 经 Agent，skillId 为空就用萝卜排版规则
  const [typesetByAgent, setTypesetByAgent] = useState<false | { skillId?: string }>(false);
  const [agentPrompt, setAgentPrompt] = useState<{ text: string; label: string; nonce: number; skillIds?: string[] } | null>(null);
  const clearAgentPrompt = useCallback(() => setAgentPrompt(null), []);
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

    if (typesetByAgent) {
      const skillId = typesetByAgent.skillId;
      setTypesetByAgent(false);
      setShowAgent(true);
      setAgentPrompt(skillId
        ? { text: buildAgentTypesetExtra(preferences, customNote), label: 'AI 一键排版（用我的 Skill + 排版偏好）', nonce: Date.now(), skillIds: [skillId] }
        : { text: buildAgentTypesetPrompt(preferences, customNote), label: 'AI 一键排版（按我的排版偏好）', nonce: Date.now() });
      return;
    }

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

  /**
   * Agent 改好了：编辑器里直接显示改动（删的标红、加的标绿），逐处「采用 / 撤回」，或者全部采用 / 全部放弃。
   * 一开始就存好撤销快照（改之前的正文），预览显示改后的效果。
   */
  const finishAgentReview = (how: 'keep' | 'discard') => {
    const current = agentReview;
    if (!current) return;
    setAgentReview(null);
    clearPendingReview(library.current?.id);
    setPendingCounts(pendingReviewCounts());
    if (how === 'discard') {
      setMarkdown(current.original);
      current.done(false);
      return;
    }
    const final = latestMarkdown.current;
    if (final === current.original) {
      current.done(false);
      return;
    }
    // 和采用 AI 结果一样：发布前作者再改的地方，会被文风学走
    setLearningBaseline(final, 'Agent 改写');
    current.done(true);
  };
  /** 文章列表上的「待审 N」 */
  const [pendingCounts, setPendingCounts] = useState<Record<string, number>>(pendingReviewCounts);
  // 换了文章：没审完的改动跟着原文章记着（正文已经存好，改之前那份在 pendingReviews 里），审阅收起；
  // 切到的文章有没审完的，等编辑器里真的换成这篇的正文后接着审（切换时文章 id 先变、字稍后才换过来）
  const reviewArticleId = library.current?.id;
  const restoreRef = useRef<{ id: string; text: string } | null>(null);
  useEffect(() => {
    setAgentReview(null);
    restoreRef.current = null;
    const saved = getPendingReview(reviewArticleId);
    if (!saved || !reviewArticleId) return;
    const text = library.current?.markdown ?? '';
    if (text === saved.original) { clearPendingReview(reviewArticleId); setPendingCounts(pendingReviewCounts()); return; }
    restoreRef.current = { id: reviewArticleId, text };
    // 只在换文章时
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reviewArticleId]);
  useEffect(() => {
    const restore = restoreRef.current;
    if (!restore || restore.id !== reviewArticleId || markdown !== restore.text) return;
    restoreRef.current = null;
    const saved = getPendingReview(restore.id);
    if (!saved) return;
    setReviewLeft(Math.max(0, saved.left));
    setAgentReview({ original: saved.original, warnings: analyzeAgentEdit(saved.original, markdown).warnings.map((warning) => warning.message), done: () => undefined });
  }, [markdown, reviewArticleId]);
  const startAgentReview = (after: string, done: (accepted: boolean) => void) => {
    // 上一轮还没审完：在它的基础上接着改，「改之前」仍是最早那一份（已经采用的几处算进去）
    const base = agentReview ? editorRef.current?.reviewOriginal() ?? agentReview.original : latestMarkdown.current;
    if (base === after) { done(false); return; }
    if (studio) closeStudio();
    replaceMarkdownWithUndo(after, 'Agent 改写');
    setReviewLeft(0);
    savePendingReview(library.current?.id, base, -1);
    setPendingCounts(pendingReviewCounts());
    setAgentReview({ original: base, warnings: analyzeAgentEdit(base, after).warnings.map((warning) => warning.message), done });
  };
  /** 审阅中：每采用 / 撤回一处，记下进度（关掉萝卜再打开也能接着审） */
  const onReviewProgress = (left: number) => {
    setReviewLeft(left);
    if (!agentReview) return;
    if (left === 0) { finishAgentReview('keep'); return; }
    savePendingReview(library.current?.id, editorRef.current?.reviewOriginal() ?? agentReview.original, left);
    setPendingCounts(pendingReviewCounts());
  };
  /** 推送、复制之前：还有没审的改动就先问一句（那些改动现在已经在正文里了） */
  const [reviewGate, setReviewGate] = useState<{ what: string; proceed: () => void } | null>(null);
  const guardReview = (what: string, proceed: () => void) => {
    if (agentReview && reviewLeft > 0) setReviewGate({ what, proceed });
    else proceed();
  };

  const handleAcceptAiResult = () => {
    if (!pendingAiResult) return;
    const label = pendingAiResult.label || 'AI 排版';
    replaceMarkdownWithUndo(pendingAiResult.analysis.cleaned, label);
    // 记下 AI 给出的版本；发布前作者若再改动，就从这些改动里学习偏好
    setLearningBaseline(pendingAiResult.analysis.cleaned, label);
    pendingAiResult.done?.(true);
    setPendingAiResult(null);
    pushToast('success', `${label}结果已采用`, '如需恢复原文，按 Ctrl+K 搜「撤销」可以恢复。');
  };



  const openLibrary = () => { void library.refresh(); setSidebarOpen(!sidebarOpen); };
  const downloadArticle = (article: Article) => libraryAction(async () => {
    const markdownToSave = article.id === library.current?.id ? latestMarkdown.current : article.markdown;
    await saveFile(markdownToSave, markdownFileName(article.title), 'text/markdown;charset=utf-8');
  }, '下载失败');
  useShortcuts({
    palette: () => setShowPalette(true),
    copy: () => guardReview('复制', () => void handleCopy()),
    publish: () => guardReview('推送', () => setShowDraftPush(true)),
    exportImage: () => setShowImageExportPanel(true),
    aiTypeset: () => void handleAITypeset(),
    settings: () => setShowSettings(true),
    library: openLibrary,
    newArticle: () => void createArticle(),
    history: () => setShowHistory(true),
    cheatsheet: () => setShowCheatsheet(true),
  });

  /** 命令面板里的全部命令：常用操作、Skill、风格方案、主题色、版式 */
  const buildCommands = (): Command[] => [
    { id: 'copy', group: '操作', label: '复制到公众号', hint: shortcutHint('copy'), keywords: 'fuzhi copy', run: () => guardReview('复制', () => void handleCopy()) },
    { id: 'copy-md-hosted', group: '操作', label: '复制 Markdown（图床链接）', keywords: 'fuzhi markdown tuchuang picgo zhihu boke', run: () => void exportHostedMarkdown('copy') },
    { id: 'export-md-hosted', group: '操作', label: '导出 Markdown（图床链接）', keywords: 'daochu markdown tuchuang picgo md', run: () => void exportHostedMarkdown('file') },
    { id: 'publish', group: '操作', label: '推送到公众号草稿箱', hint: shortcutHint('publish'), keywords: 'tuisong caogao publish draft', run: () => guardReview('推送', () => setShowDraftPush(true)) },
    { id: 'draft-box', group: '操作', label: '查看公众号草稿箱', keywords: 'caogaoxiang draft', run: () => setShowDraftBox(true) },
    { id: 'gallery', group: '操作', label: showGallery ? '收起图库' : '打开图库（常用图片、动图）', keywords: 'tuku tupian dongtu gif gallery', run: toggleGallery },
    { id: 'export', group: '操作', label: '导出图片（长图、切片）', hint: shortcutHint('exportImage'), keywords: 'daochu export changtu', run: () => setShowImageExportPanel(true) },
    { id: 'ai-typeset', group: '操作', label: 'AI 一键排版', hint: shortcutHint('aiTypeset'), keywords: 'ai paiban', disabled: isTypesetting, run: () => void handleAITypeset() },
    { id: 'agent', group: 'AI 助手', label: showAgent ? '收起 AI 写作面板' : '打开 AI 写作（Claude Code / Codex）', keywords: 'agent claude codex daili ai xiezuo', run: toggleAgent },
    // 有 Agent 时，智能配图是 AI 写作里的一个写作任务（可以改提示词、换 Skill）；没有 Agent 才用这里的老办法
    ...(hasAgent ? [] : [{ id: 'illustrate', group: '操作', label: '智能配图', keywords: 'peitu illustration', disabled: illustration.isPlanning, run: () => void illustration.requestPlan() }]),
    ...(undoSnapshot ? [{ id: 'undo-replace', group: '操作', label: `撤销：${undoSnapshot.label}`, keywords: 'chexiao undo', run: handleUndoReplace }] : []),
    { id: 'new', group: '文章', label: '新建文章', hint: shortcutHint('newArticle'), keywords: 'xinjian new', run: () => void createArticle() },
    { id: 'new-folder', group: '文章', label: '新建文件夹', keywords: 'xinjian wenjianjia folder', run: () => { setSidebarOpen(true); void libraryAction(async () => { await folderState.create(); }, '新建文件夹失败'); } },
    { id: 'import-url-new', group: '文章', label: '从链接导入为新文章', keywords: 'lianjie daoru url import xinjian', run: () => { setUrlImportTarget({}); setShowUrlImport(true); } },
    { id: 'library', group: '文章', label: sidebarOpen ? '收起文章栏' : '打开文章栏', hint: shortcutHint('library'), keywords: 'wenzhang library', run: openLibrary },
    { id: 'history', group: '文章', label: '历史版本', hint: shortcutHint('history'), keywords: 'lishi banben history', run: () => setShowHistory(true) },
    { id: 'open-file', group: '文章', label: '打开本地 .md / .txt 文件', keywords: 'dakai open file', run: () => fileInputRef.current?.click() },
    { id: 'import-url', group: '文章', label: '从链接导入到当前文章', keywords: 'lianjie daoru url import', run: () => setShowUrlImport(true) },
    { id: 'studio', group: '外观', label: '自己调主题（主题色、版式、正文、标题、链接、表格…）', keywords: 'zijitiao zhuti studio theme yanse', run: () => openStudio() },
    { id: 'sniff', group: '外观', label: '从链接扒排版（照着公众号文章生成方案）', keywords: 'fangan shengcheng', run: () => setShowSniff(true) },
    ...DENSITIES.map((item) => ({ id: `density-${item.id}`, group: '排版密度', label: `排版密度：${item.name}${density === item.id ? '（当前）' : ''}`, keywords: `midu density ${item.hint}`, run: () => setDensity(item.id) })),
    { id: 'line-numbers', group: '编辑器', label: showLineNumbers ? '隐藏行号' : '显示行号', keywords: 'hanghao line numbers', run: () => setLineNumberPref(showLineNumbers ? 'off' : 'on') },
    { id: 'preview-dark', group: '外观', label: previewDark ? '预览切回浅色' : '预览切到深色（微信深色模式）', keywords: 'shense anhei dark mode yulan', run: () => setPreviewDark(!previewDark) },
    { id: 'apply-style', group: '外观', label: '把这篇的排版应用到其他文章', keywords: 'paiban yingyong qita wenzhang tongbu style', run: () => setShowApplyStyle(true) },
    { id: 'width', group: '外观', label: previewWidth === 375 ? '预览切到宽屏 677px' : '预览切到手机 375px', keywords: 'yulan kuandu preview', run: () => setPreviewWidth(previewWidth === 375 ? 677 : 375) },
    { id: 'skill-center', group: 'AI 助手', label: 'Skill 中心', keywords: 'skill', run: () => setShowSkillCenter('list') },
    { id: 'skill-new', group: 'AI 助手', label: '新建 Skill', keywords: 'skill xinjian', run: () => setShowSkillCenter('create') },
    { id: 'profile', group: 'AI 助手', label: '我的文风', keywords: 'xiezuo dangan profile', run: () => { writerProfile.refresh(); setShowWriterProfile(true); } },
    ...skillRunner.skills.map((entry) => ({
      id: `skill-${entry.id}`, group: '运行 Skill', label: entry.skill.displayName, keywords: `skill ${entry.skill.description ?? ''}`,
      disabled: skillRunner.runningId !== null, run: () => runSkillEntry(entry),
    })),
    ...[...customStyleSchemes, ...STYLE_SCHEMES].map((scheme) => ({
      id: `scheme-${scheme.id}`, group: '套用风格方案', label: scheme.name, keywords: `fangan scheme ${scheme.description}`, run: () => handleApplyStyleScheme(scheme),
    })),
    ...Object.values(THEMES).map((theme) => ({ id: `theme-${theme.id}`, group: '主题色', label: theme.name, keywords: 'zhutise theme', run: () => handleThemeSelect(theme) })),
    ...loadCustomLayouts().map((layout) => ({ id: `layout-custom-${layout.id}`, group: '版式', label: `${layout.name}（我的版式）`, keywords: 'banshi layout wode', run: () => applySelection(applyLayout(currentStyleSelection, layout)) })),
    ...Object.values(LAYOUT_STYLES).filter((layout) => !loadHiddenLayouts().includes(layout.id)).map((layout) => ({ id: `layout-${layout.id}`, group: '版式', label: layout.name, keywords: 'banshi layout', run: () => handleLayoutSelect(layout) })),
    { id: 'backup', group: '设置与帮助', label: '备份与迁移：导出 / 导入全部数据', keywords: 'beifen daochu daoru backup qianyi', run: () => { settings.setSettingsTab('data'); setShowSettings(true); } },
    { id: 'settings', group: '设置与帮助', label: '工作台设置', hint: shortcutHint('settings'), keywords: 'shezhi settings', run: () => setShowSettings(true) },
    { id: 'cheatsheet', group: '设置与帮助', label: '语法速查', hint: shortcutHint('cheatsheet'), keywords: 'yufa help', run: () => setShowCheatsheet(true) },
  ];

  return (
    <div className="typesetter-root">
      <ToastStack items={toastItems} onDismiss={dismissToast} position="bottom" />

      <WorkbenchShell
        draftState={draftSaveState}
        sidebar={{ open: sidebarOpen, onToggle: openLibrary }}
        onFocusChange={(focus) => { if (focus) setSidebarOpenState(false); }}
        title={(
          <button className="wb-title-button" onClick={openLibrary} title={`${sidebarOpen ? '收起' : '打开'}左侧文章栏（${shortcutHint('library')}）`} aria-label={`当前文章：${library.title}，${sidebarOpen ? '收起' : '打开'}文章栏`}>
            <span>{library.title}</span><ChevronDown size={14} />
          </button>
        )}
        onHistory={() => setShowHistory(true)}
        onSettings={() => setShowSettings(true)}
        onCommand={() => setShowPalette(true)}
        onHelp={() => setShowCheatsheet(true)}
        actions={(<>
          {/* 一个 AI 入口：桌面版点主按钮开关 Agent，旁边的箭头是排版、配图、Skill、文风；网页版没有 Agent，整个是菜单 */}
          <div className={hasAgent ? 'wb-split-button wb-ai-split' : 'contents'}>
          {hasAgent && (
            <button
              type="button"
              onClick={toggleAgent}
              className={`wb-button wb-agent-button${showAgent ? ' is-on' : ''}`}
              aria-pressed={showAgent}
              title="AI 写作：让本机的 Claude Code / Codex 改这篇，写作任务和改文流程一点就开始"
            >
              <Sparkles className="h-4 w-4 wb-ai-icon" />
              AI 写作
            </button>
          )}
          <HeaderMenu
            label={hasAgent ? '' : 'AI 助手'}
            ariaLabel="AI 助手：排版、配图、Skill、文风"
            icon={hasAgent ? undefined : <Sparkles className="mr-1.5 h-4 w-4 wb-ai-icon" />}
            buttonClassName={hasAgent ? `wb-button wb-agent-button wb-split-toggle${showAgent ? ' is-on' : ''}` : 'wb-button wb-ai-button'}
            menuClassName="w-64"
            items={[
              ...(hasAgent ? [
                { key: 'sec-agent', section: 'AI 写作' },
                {
                  key: 'agent',
                  label: showAgent ? '收起 AI 写作面板' : '打开 AI 写作面板',
                  hint: '润色、去 AI 味、优化标题、改文流程……（本机的 Claude Code / Codex）',
                  icon: <Bot className="mr-2.5 h-4 w-4 text-emerald-600" />,
                  onSelect: toggleAgent,
                },
              ] : []),
              { key: 'sec-builtin', section: hasAgent ? '排版' : '排版与配图' },
              {
                key: 'ai-typeset',
                label: isTypesetting ? 'AI 排版中…' : 'AI 一键排版',
                hint: '给纯文本加上标题层级、重点和组件，先看对比再采用',
                icon: <Wand2 className={`mr-2.5 h-4 w-4 text-amber-500 ${isTypesetting ? 'animate-pulse' : ''}`} />,
                disabled: isTypesetting,
                onSelect: () => void handleAITypeset(),
              },
              // 有 Agent 时智能配图在 AI 写作的写作任务里
              ...(hasAgent ? [] : [{
                key: 'illustrate',
                label: illustration.isPlanning ? '正在规划配图…' : '智能配图',
                hint: '按段落挑出适合配图的位置，生成场景图或信息图',
                icon: <ImagePlus className={`mr-2.5 h-4 w-4 text-sky-500 ${illustration.isPlanning ? 'animate-pulse' : ''}`} />,
                disabled: illustration.isPlanning,
                onSelect: () => void illustration.requestPlan(),
              }]),
              { key: 'sec-write', section: '我的 Skill' },
              ...skillMenuItems,
              {
                key: 'skill-new',
                label: skillMenuItems.length ? '新建 Skill…' : '新建第一个 Skill…',
                hint: skillMenuItems.length ? undefined : '把常让 AI 做的事写成 Skill，一点就能用',
                icon: <Plus className="mr-2.5 h-4 w-4 text-emerald-600" />,
                onSelect: () => setShowSkillCenter('create'),
              },
              { key: 'sec-mine', section: '我的' },
              {
                key: 'writer-profile',
                label: writerProfile.learning ? '我的文风（学习中…）' : '我的文风',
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
            ]}
          />
          </div>
          <HeaderMenu
            label="导出"
            icon={<Share className="mr-1.5 h-4 w-4" />}
            ariaLabel="导出"
            buttonClassName="wb-button"
            menuClassName="w-80"
            items={[
              {
                key: 'copy',
                label: '复制正文',
                shortcut: shortcutHint('copy'),
                ...(getLocalImagesBridge() ? { hint: '本机图片先传到 PicGo，正文不变' } : {}),
                icon: <ClipboardCopy className="mr-2.5 h-4 w-4 text-slate-500" />,
                onSelect: () => guardReview('复制', () => void handleCopy()),
              },
              {
                key: 'copy-md-hosted',
                label: '复制 Markdown（图床链接）',
                hint: '给知乎、博客、GitHub 这类认 Markdown 的地方',
                icon: <FileText className="mr-2.5 h-4 w-4 text-slate-500" />,
                onSelect: () => void exportHostedMarkdown('copy'),
              },
              {
                key: 'export-md-hosted',
                label: '导出 Markdown（图床链接）',
                hint: '存成 .md 文件，图片全是图床链接',
                icon: <FileDown className="mr-2.5 h-4 w-4 text-slate-500" />,
                onSelect: () => void exportHostedMarkdown('file'),
              },
              {
                key: 'export-image',
                label: '导出长图',
                shortcut: shortcutHint('exportImage'),
                icon: <ImageDown className="mr-2.5 h-4 w-4 text-slate-500" />,
                onSelect: () => setShowImageExportPanel(true),
              },
            ]}
          />
          <div className="wb-split-button wb-push-split">
            <button onClick={() => guardReview('推送', () => setShowDraftPush(true))} className="wb-button" title={`图片自动上传，直接推进公众号草稿箱，不会群发（${shortcutHint('publish')}）`}>
              <Send className="h-4 w-4" />
              推草稿
            </button>
            <HeaderMenu
              label=""
              ariaLabel="草稿箱"
              buttonClassName="wb-button wb-split-toggle"
              menuClassName="w-48"
              items={[
                {
                  key: 'draft-box',
                  label: '查看草稿箱',
                  icon: <Layers className="mr-2.5 h-4 w-4 text-slate-500" />,
                  onSelect: () => setShowDraftBox(true),
                },
              ]}
            />
          </div>
          {/* 最常用的一步：复制后直接粘进公众号后台。顶栏只有这一个实心按钮 */}
          <button
            type="button"
            onClick={() => guardReview('复制', () => void handleCopy())}
            className="wb-button wb-primary-button wb-copy-button"
            title={`复制排好版的正文，到公众号后台粘贴（${shortcutHint('copy')}）`}
          >
            <ClipboardCopy className="h-4 w-4" />
            复制到公众号
          </button>
        </>)}
      >

      <div className="wb-body">
      {sidebarOpen && <div className="lib-backdrop" aria-hidden onClick={() => setSidebarOpenState(false)} />}
      {sidebarOpen && (
        <LibrarySidebar
          articles={visibleArticles}
          folders={folderState.folders}
          currentId={library.current?.id}
          error={library.error}
          expanded={folderState.expanded}
          onToggleFolder={folderState.setExpanded}
          onOpen={(id) => void openArticle(id)}
          onCreate={(folderId) => void createArticle(folderId)}
          onCreateFolder={(parentId) => folderState.create(parentId).catch((e) => { pushToast('error', '新建文件夹失败', e instanceof Error ? e.message : String(e)); throw e; })}
          onImportUrl={(folderId) => { setUrlImportTarget({ folderId }); setShowUrlImport(true); }}
          onOpenFile={() => fileInputRef.current?.click()}
          onRename={(id, title) => void libraryAction(() => library.rename(id, title), '重命名失败')}
          onRenameFolder={(id, name) => void libraryAction(() => folderState.rename(id, name), '文件夹改名失败')}
          onDuplicate={(id) => {
            const run = () => void libraryAction(async () => { await library.duplicate(id); pushToast('success', '已复制一份'); }, '复制失败');
            if (id === library.current?.id) guardReview('复制这篇文章', run); else run();
          }}
          pendingReviews={pendingCounts}
          onSetFinal={(id, final) => void libraryAction(async () => {
            await library.setArticleMeta(id, { finalizedAt: final ? Date.now() : undefined });
            pushToast('success', final ? '已标为定稿' : '已取消定稿', final ? '之后再改正文，文章栏会提示「定稿后改过」。' : undefined);
          }, final ? '标为定稿失败' : '取消定稿失败')}
          onDownload={(article) => void downloadArticle(article)}
          workspace={workspace ? {
            name: workspace.dir.split(/[\\/]/).filter(Boolean).pop() ?? workspace.dir,
            path: workspace.dir,
            onOpenFolder: () => void libraryAction(() => workspace.reveal(), '打不开文件夹'),
            onSwitch: () => void libraryAction(async () => { await library.flush(); await switchWorkspace(); }, '换工作区失败'),
            onReveal: (id) => void libraryAction(() => workspace.reveal(id), '打不开文件夹'),
          } : undefined}
          onDelete={(id) => void deleteArticle(id)}
          onDeleteFolder={(id) => void libraryAction(async () => {
            const name = folderState.folders.find((folder) => folder.id === id)?.name ?? '';
            const { moves, moved } = await folderState.remove(id, library.articles);
            await library.move(moves);
            await library.refresh();
            pushToast('success', `文件夹「${name}」已删除`, moved ? `里面的 ${moved} 篇文章移到了上一层。` : undefined);
          }, '删除文件夹失败')}
          onMoveArticle={(id, folderId) => void libraryAction(() => library.move([{ id, folderId }]), '移动失败')}
          onMoveFolder={(id, parentId) => void libraryAction(() => folderState.move(id, parentId), '移动文件夹失败')}
          onCollapse={() => setSidebarOpen(false)}
        />
      )}
      <main
        ref={splitPane.containerRef}
        className={`wb-editor-grid${splitPane.dragging ? ' is-resizing' : ''} show-${narrowPane}`}
        style={{ gridTemplateColumns: `minmax(0, ${splitPane.split}fr) minmax(0, ${100 - splitPane.split}fr)` }}
      >
        {/* 窄屏（≤ 900px）一次只放一栏，用这两个标签切换；宽屏时整条隐藏 */}
        <div className="wb-narrow-tabs" role="tablist" aria-label="编辑或预览">
          <button type="button" role="tab" aria-selected={narrowPane === 'edit'} onClick={() => setNarrowPane('edit')}><PenLine className="h-3.5 w-3.5" />编辑</button>
          <button type="button" role="tab" aria-selected={narrowPane === 'preview'} onClick={() => setNarrowPane('preview')}><Eye className="h-3.5 w-3.5" />预览</button>
        </div>
        <section className="wb-editor-pane" aria-label="正文编辑">
          <input
            ref={fileInputRef}
            type="file"
            accept=".md,.markdown,.txt"
            onChange={handleLocalFilePick}
            className="hidden"
          />
          {library.conflict && (
            <div className="wb-conflict-bar" role="alert">
              <span>「{library.conflict.title}」在别的程序里被改过，编辑器里也有没存进文件的改动。</span>
              <button type="button" onClick={() => void libraryAction(() => library.resolveConflict('disk'), '载入失败')}>用硬盘上的</button>
              <button type="button" onClick={() => void libraryAction(() => library.resolveConflict('mine'), '保存失败')}>保留我的</button>
              <small>另一份会存进历史版本</small>
            </div>
          )}
          <EditorToolbar
            onFormat={(action) => editorRef.current?.format(action)}
            lineNumbers={showLineNumbers}
            onLineNumbersChange={(value) => setLineNumberPref(value ? 'on' : 'off')}
            trailing={<ArticleImages markdown={markdown} onReplace={(expected,next)=>{
              if(latestMarkdown.current!==expected)throw Error('正文已变化，请重新选择图片');
              const snapshot={label:'替换文章图片',markdown:expected,savedAt:Date.now()};
              cacheReplace(next,snapshot);
              recordUndo(snapshot);setMarkdown(next);
            }}/>}
          />
          <div className="wb-editor-body">
            {agentReview && (
              <div className="wb-review" role="region" aria-label="审阅 Agent 的改动">
                <div className="wb-review-main">
                  <span className="wb-review-dot" aria-hidden="true" />
                  <span className="wb-review-text">
                    <strong>Agent 改了 {reviewLeft > 0 ? <b>{reviewLeft}</b> : ''} 处，逐处「采用 / 撤回」</strong>
                    <span className="wb-review-hint">红色删掉、绿色新加；预览是改后的样子</span>
                  </span>
                  <span className="wb-review-acts">
                    <button type="button" className="wb-review-nav" onClick={() => editorRef.current?.prevChange()} title="上一处" aria-label="上一处改动"><ChevronUp size={14} /></button>
                    <button type="button" className="wb-review-nav" onClick={() => editorRef.current?.nextChange()} title="下一处" aria-label="下一处改动"><ChevronDown size={14} /></button>
                    <button type="button" className="wb-review-btn" onClick={() => finishAgentReview('discard')}>全部放弃</button>
                    <button type="button" className="wb-review-btn is-primary" onClick={() => finishAgentReview('keep')}>全部采用</button>
                  </span>
                </div>
                {agentReview.warnings.length > 0 && <p className="wb-review-warn">{agentReview.warnings.join(' ')}</p>}
                <KeyFactList changes={keyChanges} onPick={(change) => editorRef.current?.select(change.fromB, change.toB)} />
              </div>
            )}
            <Editor
              value={markdown}
              onChange={setMarkdown}
              ref={editorRef}
              showLineNumbers={showLineNumbers}
              reviewOriginal={agentReview?.original ?? null}
              onReviewLeft={onReviewProgress}
              onKeyChanges={setKeyChanges}
              onScroll={handleEditorScroll}
              onUploadError={(name, reason) => pushToast('error', `「${name}」没有传到 PicGo 图床`, reason)}
            />
          </div>
          {/* 文章下面的状态栏：字数、阅读时长、发布前检查（点开清单向上展开） */}
          <footer className="wb-status-bar" aria-label="文章状态">
            <PublishCheck report={publishReport} onJump={jumpToLine} placement="up" />
          </footer>
        </section>

        <div className="wb-splitter" style={{ left: `${splitPane.split}%` }} {...splitPane.handleProps} />

        <section className="wb-preview-pane" aria-label="公众号预览">
          <div ref={styleBarRef} className="wb-pane-bar wb-style-bar" aria-label="文章外观">
            <div className="wb-bar-group">
              <span className="wb-bar-label" aria-hidden="true">主题</span>
              <ThemeDots active={activeTheme} onSelect={handleThemeSelect} />
              <span className="wb-bar-divider" aria-hidden="true" />
              <span className="wb-bar-label" aria-hidden="true">版式</span>
              <LayoutPicker
                selection={currentStyleSelection}
                onBuiltin={(layoutId) => handleLayoutSelect(LAYOUT_STYLES[layoutId])}
                onCustom={(layout) => applySelection(applyLayout(currentStyleSelection, layout))}
              />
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
                onSniff={() => setShowSniff(true)}
                onApplyToOthers={() => setShowApplyStyle(true)}
                onStudio={() => openStudio()}
                onExport={handleExportCustomStyleSchemes}
              />
              <TypographyControl
                value={activeTypography}
                emphasisValue={activeEmphasis}
                themeColor={activeTheme.emphasis || activeTheme.highlight}
                layoutId={activeLayoutStyle.id}
                onChange={setActiveTypography}
                onEmphasisChange={setActiveEmphasis}
                density={density}
                onDensityChange={setDensity}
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
              {/* 图库：和「排版」「组件」同一种按钮（样式由 .wb-pane-bar .relative>button[aria-expanded] 统一，窄时只留图标） */}
              <div className="relative">
                <button
                  type="button"
                  onClick={toggleGallery}
                  aria-expanded={showGallery}
                  aria-label="图库"
                  title="图库：常用的图片和动图，点一下插进正文"
                  className="flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-gray-200 bg-white px-2.5 text-xs font-medium text-gray-600 shadow-sm transition-colors hover:border-gray-300 hover:bg-gray-50"
                >
                  <Images className="h-3.5 w-3.5" />
                  图库
                </button>
              </div>
            </div>
          </div>

          {studio && (
            <div className="wb-pick-hint" role="status">
              {pickHover ? <>点一下改「<b>{SECTION_TITLES[pickHover]}</b>」</> : '点预览里的任何元素，右边直接跳到它的设置'}
            </div>
          )}
          {editingScheme && !studio && (
            <div className="wb-scheme-editing" role="status">
              <Pencil className="h-3.5 w-3.5" />
              <span className="wb-scheme-editing-name">正在编辑方案「{editingScheme.name}」</span>
              <span className="wb-scheme-editing-state">{editingDirty ? '有未保存的修改' : '已保存'}</span>
              <span className="wb-scheme-editing-actions">
                <button type="button" onClick={handleResetEditingStyleScheme} disabled={!editingDirty}>恢复</button>
                <button type="button" onClick={handleSaveEditingStyleScheme} disabled={!editingDirty} className="is-primary">保存</button>
                <button type="button" onClick={async () => {
                  if (editingDirty && !(await confirmDialog({ title: '还有修改没保存，结束编辑吗？', message: '没保存的修改仍然显示在预览里，但不会写进方案。', confirmLabel: '结束编辑' }))) return;
                  setEditingSchemeId(null);
                }}>完成编辑</button>
              </span>
            </div>
          )}
          <div className={`wb-preview-stage${previewWidth === 375 ? ' is-phone' : ''}`}>
            {/* 看的方式（手机 / 宽屏、浅色 / 深色）不属于文章外观，浮在画布右上角，不和主题、版式挤在一条工具栏里 */}
            <div className="wb-view-pill">
              <div className="wb-segmented" role="group" aria-label="预览宽度">
                <button aria-pressed={previewWidth === 375} onClick={() => setPreviewWidth(375)} title="手机 375px" aria-label="手机宽度预览"><Smartphone className="h-3.5 w-3.5" /></button>
                <button aria-pressed={previewWidth === 677} onClick={() => setPreviewWidth(677)} title="宽屏 677px" aria-label="宽屏预览"><Monitor className="h-3.5 w-3.5" /></button>
              </div>
              <div className="wb-segmented wb-preview-mode" role="group" aria-label="预览颜色">
                <button aria-pressed={!previewDark} onClick={() => setPreviewDark(false)} title="浅色" aria-label="浅色预览"><Sun className="h-3.5 w-3.5" /></button>
                <button aria-pressed={previewDark} onClick={() => setPreviewDark(true)} title={'深色：读者开了微信深色模式时看到的样子\n只影响预览，复制、推送的还是原来的'} aria-label="深色预览（微信深色模式）"><Moon className="h-3.5 w-3.5" /></button>
              </div>
            </div>
            {previewWidth === 375 ? (
              <div className="wb-preview-scroll is-phone">
                <PhoneFrame title={library.title} author={library.current?.meta.author} scrollRef={previewScrollRef} onScroll={handlePreviewScroll} dark={previewDark}>
                  <div data-preview-frame data-width={375} className="wb-preview-frame is-phone">
                <Preview
                  markdown={markdown}
                  theme={activeTheme}
                  layoutStyle={activeLayoutStyle}
                  imageStyle={activeImageStyle}
                  emphasis={activeEmphasis}
                  typography={renderTypography}
                  componentStyle={activeComponentStyle}
                  elementStyle={activeElementStyle}
                  linkFootnotes={linkFootnotes}
                  sourceAnchors
                />
                  </div>
                </PhoneFrame>
              </div>
            ) : (
              <div
                ref={previewScrollRef}
                onScroll={handlePreviewScroll}
                className={`wb-preview-scroll${previewDark ? ' is-dark' : ''}`}
              >
                <FitToWidth width={previewWidth}>
                <div
                  style={{ width: `${previewWidth}px`, margin: '0 auto' }}
                  data-preview-frame
                  data-width={previewWidth}
                  className={`wb-preview-frame${previewDark ? ' is-dark' : ''}`}
                >
                <div className="wb-preview-content">
                <div ref={wideBodyRef} className="wb-preview-body">
                <Preview
                  markdown={markdown}
                  theme={activeTheme}
                  layoutStyle={activeLayoutStyle}
                  imageStyle={activeImageStyle}
                  emphasis={activeEmphasis}
                  typography={renderTypography}
                  componentStyle={activeComponentStyle}
                  elementStyle={activeElementStyle}
                  linkFootnotes={linkFootnotes}
                  sourceAnchors
                />
                </div>
                {previewDark && <PreviewDarkLayer hostRef={wideBodyRef} />}
                </div>
                </div>
                </FitToWidth>
              </div>
            )}
          </div>
        </section>
      </main>
      {studio && (
        <ThemeStudio
          value={studioValue}
          origin={studio.origin}
          onChange={applyStudioValue}
          pick={studioPick}
          schemes={{ featured: STYLE_SCHEMES, mine: customStyleSchemes }}
          startId={studio.startId}
          onStart={startStudioFrom}
          editing={editingScheme ? { name: editingScheme.name } : undefined}
          onSaveEditing={() => { handleSaveEditingStyleScheme(); rebaseStudio(); }}
          onSaveAs={(name) => { const scheme = handleSaveAsStyleScheme(name); rebaseStudio(scheme.id); }}
          onSniff={() => setShowSniff(true)}
          onClose={closeStudio}
        />
      )}
      {showGallery && <GalleryPanel onInsert={(block) => editorRef.current?.insertBlock(block)} onClose={() => setShowGallery(false)} />}
      {showAgent && library.current && (
        <AgentPanel
          key={library.current.id}
          articleId={library.current.id}
          title={library.title}
          getMarkdown={() => latestMarkdown.current}
          onReview={(_before, after, done) => startAgentReview(after, done)}
          onTypeset={(skillId) => { setTypesetByAgent({ skillId }); setShowFormatPreferences(true); }}
          promptRequest={agentPrompt}
          onPromptTaken={clearAgentPrompt}
          onClose={() => setShowAgent(false)}
          skills={agentSkills}
          getProfile={() => loadProfile().content}
          onProfileChange={(content) => {
            saveProfileContent(content, 'Agent 记下的偏好');
            writerProfile.refresh();
          }}
          skillRequest={agentSkillRequest}
        />
      )}
      {studio && <PreviewPicker rootId="wechat-article-preview" onPick={handleStudioPick} onHover={setPickHover} />}
      </div>
      </WorkbenchShell>

      {showPalette && <CommandPalette commands={buildCommands()} onClose={() => setShowPalette(false)} />}
      {picgoPrompt && (
        <PicgoOfflineDialog
          kind={picgoPrompt.kind}
          count={picgoPrompt.count}
          onClose={() => setPicgoPrompt(null)}
          onRetry={() => { const prompt = picgoPrompt; setPicgoPrompt(null); if (prompt.kind === 'copy') void handleCopy(); else void exportHostedMarkdown(prompt.target ?? 'file'); }}
          onForce={() => { const prompt = picgoPrompt; setPicgoPrompt(null); if (prompt.kind === 'copy') void handleCopy({ force: true }); else void exportHostedMarkdown(prompt.target ?? 'file', { force: true }); }}
          onPush={() => { setPicgoPrompt(null); guardReview('推送', () => setShowDraftPush(true)); }}
        />
      )}
      {showApplyStyle && (
        <ApplyStyleDialog
          currentId={library.current?.id}
          articles={library.articles}
          style={studioValue}
          onApply={(ids) => void applyStyleToArticles(ids)}
          onClose={() => setShowApplyStyle(false)}
        />
      )}
      {showSniff && (
        <SniffSchemeDialog
          base={currentStyleSelection}
          onClose={() => setShowSniff(false)}
          onSave={(result) => {
            setShowSniff(false);
            const scheme = saveSniffedScheme(result);
            pushToast('success', '方案已生成并套用', `“${scheme.name}”已加入我的方案，可以继续微调后保存。`);
          }}
        />
      )}
      {showUrlImport && (
        <ImportUrlDialog
          target={urlImportTarget ? { kind: 'new', folder: folderState.folders.find((folder) => folder.id === urlImportTarget.folderId)?.name } : { kind: 'current' }}
          onClose={() => { setShowUrlImport(false); setUrlImportTarget(null); }}
          onImported={(result, { sniff }) => {
            setShowUrlImport(false);
            const target = urlImportTarget;
            setUrlImportTarget(null);
            // 图片和排版是两件独立的事：哪件没成都不影响草稿本身
            const notes: string[] = [];
            const { mode, saved, missed, firstError } = result.images;
            if (saved) notes.push(mode === 'local' ? `${saved} 张图存进了本机 images 文件夹` : `${saved} 张图传到了 PicGo 图床`);
            if (sniff && result.doc) {
              try {
                notes.push(`排版扒成了方案「${saveSniffedScheme(sniffScheme(result.doc, currentStyleSelection)).name}」`);
              } catch (error) {
                notes.push(`排版没扒到：${error instanceof Error ? error.message : String(error)}`);
              }
            }
            if (target) {
              void libraryAction(async () => {
                showArticle(await library.create(result.markdown, target.folderId));
                if (target.folderId) folderState.setExpanded(target.folderId, true);
                closeSidebarIfOverlay();
                pushToast('success', `已导入「${result.title}」`, notes.join('；'));
              }, '导入失败');
            } else {
              handleExternalImport(result.title, result.markdown, 'url');
              if (notes.length) pushToast('info', '已抓取正文', notes.join('；'));
            }
            if (missed) {
              pushToast('error', `${missed} 张图片没${mode === 'local' ? '存下来' : '传到 PicGo 图床'}`, `正文里还是原地址。${firstError ?? ''}`);
            }
          }}
        />
      )}
      {pendingImport && <ImportArticleModal source={pendingImport} error={importError} hasContent={Boolean(markdown.trim())} onImport={confirmExternalImport} onClose={() => { setPendingImport(null); setImportError(''); }} />}

      {settings.showSettings && <SettingsDialog settings={settings} />}

      {reviewGate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) setReviewGate(null); }}>
          <div data-ui-surface role="alertdialog" aria-modal="true" aria-labelledby="review-gate-title" className="w-[min(440px,100%)] rounded-2xl bg-white p-5 shadow-2xl ring-1 ring-black/5">
            <h2 id="review-gate-title" className="text-[15px] font-semibold text-gray-900">还有 {reviewLeft} 处 Agent 的改动没审阅</h2>
            <p className="mt-2 text-[13px] leading-6 text-gray-600">这些改动现在已经在正文里了，{reviewGate.what}会把它们一起带上。先逐处看一遍更稳妥，尤其是数字、日期、人名和引用。</p>
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <button type="button" autoFocus className="h-[30px] rounded-lg border border-gray-300 bg-white px-3 text-[13px] text-gray-700 hover:bg-gray-50" onClick={() => { setReviewGate(null); editorRef.current?.nextChange(); }}>去审阅</button>
              <button type="button" className="h-[30px] rounded-lg bg-emerald-600 px-3 text-[13px] font-medium text-white hover:bg-emerald-700" onClick={() => { const gate = reviewGate; setReviewGate(null); finishAgentReview('keep'); gate.proceed(); }}>全部采用，继续{reviewGate.what}</button>
            </div>
          </div>
        </div>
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
          onPushed={() => writerProfile.learnFromEdits(latestMarkdown.current)}
          onOpenSettings={() => openWechatSettings(true)}
          onOpenDraftBox={() => { setShowDraftPush(false); setShowDraftBox(true); }}
        />
      )}
      {showDraftBox && (
        <DraftBoxModal
          onClose={() => setShowDraftBox(false)}
          onOpenSettings={() => { setShowDraftBox(false); openWechatSettings(false); }}
          onOverwrite={(mediaId, appId) => void libraryAction(async () => {
            // 推送窗口默认覆盖「上次推送的那篇」：把它指向选中的草稿再打开
            await library.updateMeta({ draftMediaId: mediaId, draftAppId: appId });
            setShowDraftBox(false);
            setShowDraftPush(true);
          }, '打开推送窗口失败')}
          onImport={(title, markdown) => void libraryAction(async () => {
            showArticle(await library.create(markdown));
            setShowDraftBox(false);
            pushToast('success', '已导入为新文章', title);
          }, '导入失败')}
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
      {showCheatsheet && (
        <CheatsheetModal
          onClose={() => setShowCheatsheet(false)}
          onInsert={(code) => editorRef.current?.insertBlock(code)}
          renderPreview={(code, elementId) => (
            <Preview
              markdown={code}
              elementId={elementId}
              theme={activeTheme}
              layoutStyle={activeLayoutStyle}
              imageStyle={activeImageStyle}
              emphasis={activeEmphasis}
              typography={renderTypography}
              componentStyle={activeComponentStyle}
              elementStyle={activeElementStyle}
            />
          )}
        />
      )}
      {showFormatPreferences && (
        <FormatPreferenceModal
          value={formatPreferences}
          onChange={setFormatPreferences}
          customNote={formatCustomNote}
          onCustomNoteChange={setFormatCustomNote}
          onConfirm={() => void runAITypeset()}
          onClose={() => { setShowFormatPreferences(false); setTypesetByAgent(false); }}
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
          onRun={(entry) => runSkillEntry(entry)}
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
          onImportGithub={async (items) => {
            const entries = await importGithubSkills(items);
            skillRunner.refresh();
            pushToast('success', `已从 GitHub 导入 ${entries.length} 个 Skill`, entries.map((entry) => `「${entry.skill.displayName}」`).join(''));
            return entries.length;
          }}
          onImportLocal={async (items) => {
            const entries = await importLocalSkills(items);
            skillRunner.refresh();
            pushToast('success', `已从本机导入 ${entries.length} 个 Skill`, entries.map((entry) => `「${entry.skill.displayName}」`).join(''));
            return entries.length;
          }}
          onUpdateGithub={async (entry) => {
            if (isLocalOrigin(entry.origin)) await updateLocalSkill(entry);
            else await updateGithubSkill(entry);
            skillRunner.refresh();
          }}
          onRemove={(entry) => {
            removeImportedSkill(entry.id);
            void removeSkillFiles(entry.id);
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
                typography={renderTypography}
                componentStyle={activeComponentStyle}
                elementStyle={activeElementStyle}
                linkFootnotes={linkFootnotes}
              />
            </div>
          )}
          onAccept={handleAcceptAiResult}
          onDiscard={() => {
            pendingAiResult.done?.(false);
            setPendingAiResult(null);
            pushToast('info', `已放弃${pendingAiResult.label === 'Agent 改写' ? ' Agent 的改动' : ' AI 排版结果'}`, '正文保持不变。');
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
          onClose={() => setShowImageExportPanel(false)}
        />
      )}
    </div>
  );
}

export default TypesetterView;
