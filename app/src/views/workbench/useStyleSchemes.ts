/**
 * 文章外观的状态：主题色、版式、图片样式、强调、字体排版、组件样式，以及「我的方案」的增删改。
 * 从 TypesetterView 拆出来，只搬代码、不改行为。
 */
import { useEffect, useState } from 'react';
import type { ElementStyleConfig } from '../../core/elementStyle';
import type { ToastTone } from '../../components/ui/ToastStack';
import { DEFAULT_IMAGE_STYLE, DEFAULT_LAYOUT_STYLE, IMAGE_STYLES, LAYOUT_STYLES } from '../../core/style';
import type { ImageStyle, LayoutStyle } from '../../core/style';
import { DEFAULT_EMPHASIS_CONFIG } from '../../core/emphasis';
import type { EmphasisConfig } from '../../core/emphasis';
import { DEFAULT_TYPOGRAPHY_CONFIG, createTypographyConfigForLayout } from '../../core/typography';
import type { TypographyConfig } from '../../core/typography';
import { DEFAULT_COMPONENT_STYLE_CONFIG } from '../../core/componentStyle';
import type { ComponentStyleConfig } from '../../core/componentStyle';
import {
  STYLE_SCHEMES,
  createCustomStyleScheme,
  duplicateAsCustomStyleScheme,
  findActiveStyleScheme,
  loadCustomStyleSchemes,
  normalizeStyleSelection,
  parseImportedStyleSchemes,
  saveCustomStyleSchemes,
  serializeCustomStyleSchemes,
  styleSchemeMatchesSelection,
  updateCustomStyleScheme,
} from '../../core/styleScheme';
import type { CurrentStyleSelection, StyleScheme } from '../../core/styleScheme';
import { DEFAULT_THEME, getTheme } from '../../core/theme';
import type { Theme } from '../../core/theme';
import { saveFile } from '../../services/saveFile';
import { confirmDialog } from '../../components/ui/confirm';
import type { ToastOptions } from './useToasts';

type PushToast = (tone: ToastTone, title: string, message?: string, options?: ToastOptions) => unknown;

/** 当前用的样式存在本机，下次打开还是这个样子 */
const CURRENT_STYLE_KEY = 'gzh_current_style';

function loadCurrentStyle(): CurrentStyleSelection | null {
  try { return normalizeStyleSelection(JSON.parse(localStorage.getItem(CURRENT_STYLE_KEY) || 'null')); } catch { return null; }
}

export function useStyleSchemes(pushToast: PushToast) {
  const [saved] = useState(loadCurrentStyle);
  const [activeTheme, setActiveTheme] = useState<Theme>(() => getTheme(saved?.themeId) || DEFAULT_THEME);
  const [activeLayoutStyle, setActiveLayoutStyle] = useState<LayoutStyle>(() => (saved && LAYOUT_STYLES[saved.layoutId]) || DEFAULT_LAYOUT_STYLE);
  const [activeImageStyle, setActiveImageStyle] = useState<ImageStyle>(() => (saved && IMAGE_STYLES[saved.imageStyleId]) || DEFAULT_IMAGE_STYLE);
  const [activeEmphasis, setActiveEmphasis] = useState<EmphasisConfig>(() => saved?.emphasis ?? DEFAULT_EMPHASIS_CONFIG);
  const [activeTypography, setActiveTypography] = useState<TypographyConfig>(() => saved?.typography ?? DEFAULT_TYPOGRAPHY_CONFIG);
  const [activeComponentStyle, setActiveComponentStyle] = useState<ComponentStyleConfig>(() => saved?.componentStyle ?? DEFAULT_COMPONENT_STYLE_CONFIG);
  const [activeElementStyle, setActiveElementStyle] = useState<ElementStyleConfig>(() => saved?.elementStyle ?? {});
  const [customStyleSchemes, setCustomStyleSchemes] = useState<StyleScheme[]>(loadCustomStyleSchemes);
  const [editingSchemeId, setEditingSchemeId] = useState<string | null>(null);

  const currentStyleSelection: CurrentStyleSelection = {
    themeId: activeTheme.id,
    layoutId: activeLayoutStyle.id,
    imageStyleId: activeImageStyle.id,
    emphasis: activeEmphasis,
    typography: activeTypography,
    componentStyle: activeComponentStyle,
    elementStyle: activeElementStyle,
  };
  const currentStyleJson = JSON.stringify(currentStyleSelection);
  useEffect(() => {
    try { localStorage.setItem(CURRENT_STYLE_KEY, currentStyleJson); } catch { /* 存不下就只在本次生效 */ }
  }, [currentStyleJson]);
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
    paper: activeElementStyle.paper ?? (activeLayoutStyle.id === 'dark' ? '#0F172A' : '#FFFFFF'),
    ink: activeLayoutStyle.id === 'dark' ? '#E2E8F0' : '#1F2937',
    accent: activeTheme.primary,
    soft: activeEmphasis.color,
  };

  const handleThemeSelect = (theme: Theme) => {
    setActiveTheme(theme);
    setActiveEmphasis((current) => ({
      ...current,
      color: (theme.emphasis || theme.highlight).toUpperCase(),
    }));
  };

  /** 整套换掉之后给一个「撤销」：换版式、套方案都会覆盖排版和组件里自己调过的设置 */
  const offerUndo = (title: string) => {
    const before = currentStyleSelection;
    pushToast('success', title, undefined, { action: { label: '撤销', run: () => applySelection(before) } });
  };

  const handleLayoutSelect = (layoutStyle: LayoutStyle) => {
    offerUndo(`已换成「${layoutStyle.name}」版式`);
    setActiveLayoutStyle(layoutStyle);
    setActiveTypography(createTypographyConfigForLayout(layoutStyle.id));
    setActiveComponentStyle(DEFAULT_COMPONENT_STYLE_CONFIG);
  };

  const applyScheme = (scheme: StyleScheme, keepEditing: boolean) => {
    if (!keepEditing) offerUndo(`已套用「${scheme.name}」`);
    setEditingSchemeId(keepEditing ? scheme.id : null);
    setActiveTheme(getTheme(scheme.themeId) || DEFAULT_THEME);
    setActiveLayoutStyle(LAYOUT_STYLES[scheme.layoutId] || DEFAULT_LAYOUT_STYLE);
    setActiveImageStyle(IMAGE_STYLES[scheme.imageStyleId] || DEFAULT_IMAGE_STYLE);
    setActiveEmphasis({ ...scheme.emphasis });
    setActiveTypography({ ...scheme.typography });
    setActiveComponentStyle({ ...scheme.componentStyle });
    setActiveElementStyle({ ...scheme.elementStyle });
  };

  const handleApplyStyleScheme = (scheme: StyleScheme, keepEditing = false) => {
    if (!keepEditing && editingSchemeId && editingDirty) {
      void confirmDialog({ title: '当前方案有未保存的修改，放弃吗？', confirmLabel: '放弃修改', danger: true })
        .then((ok) => { if (ok) applyScheme(scheme, false); });
      return;
    }
    applyScheme(scheme, keepEditing);
  };

  /** 直接换成某个组合（不动「正在编辑的方案」），「自己调」里放弃修改时用 */
  const applySelection = (selection: CurrentStyleSelection) => {
    setActiveTheme(getTheme(selection.themeId) || DEFAULT_THEME);
    setActiveLayoutStyle(LAYOUT_STYLES[selection.layoutId] || DEFAULT_LAYOUT_STYLE);
    setActiveImageStyle(IMAGE_STYLES[selection.imageStyleId] || DEFAULT_IMAGE_STYLE);
    setActiveEmphasis({ ...selection.emphasis });
    setActiveTypography({ ...selection.typography });
    setActiveComponentStyle({ ...selection.componentStyle });
    setActiveElementStyle({ ...selection.elementStyle });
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
    return scheme;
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

    const count = customStyleSchemes.length;
    void saveFile(serializeCustomStyleSchemes(customStyleSchemes), `wechat-style-schemes-${new Date().toISOString().slice(0, 10)}.json`, 'application/json;charset=utf-8')
      .then((result) => { if (result !== 'cancelled') pushToast('success', '方案已导出', `已导出 ${count} 套个人方案。`); });
  };


  return {
    applySelection,
    activeStyleScheme,
    currentSchemePreview,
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
    setActiveLayoutStyle,
    activeTheme,
    setActiveTheme,
    activeTypography,
    setActiveTypography,
    activeElementStyle,
    setActiveElementStyle,
    customStyleSchemes,
    setCustomStyleSchemes,
    editingSchemeId,
    setEditingSchemeId,
  };
}
