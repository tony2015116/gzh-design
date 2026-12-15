/**
 * 文章库存在哪：桌面版打开了工作区就是硬盘上的文件夹（workspaceLibrary.ts），
 * 否则是浏览器数据库（libraryStore.ts，网页版、以及迁移前的老数据）。两边的函数签名一样。
 */
import * as idb from './libraryStore';
import { getWorkspace, type ImportFailure } from '../workspace/workspaceLibrary';
import type { Article, ArticleVersion } from './libraryModel';

const pick = () => getWorkspace() ?? idb;

export const listArticles = (): Promise<Article[]> => pick().listArticles();
export const getArticle = (id: string): Promise<Article | undefined> => pick().getArticle(id);
export const putArticle = (article: Article): Promise<void> => pick().putArticle(article);
export const deleteArticle = (id: string): Promise<void> => pick().deleteArticle(id);
export const listVersions = (articleId: string): Promise<ArticleVersion[]> => pick().listVersions(articleId);
export const addVersion = (version: ArticleVersion): Promise<void> => pick().addVersion(version);
export const exportLibrary = () => pick().exportLibrary();
/** 返回没写进去的文章（浏览器数据库是一个事务：要么全成、要么抛错） */
export const importLibrary = async (articles: Article[], versions: ArticleVersion[], clear: boolean): Promise<ImportFailure[]> => {
  const workspace = getWorkspace();
  // 工作区里不清空：作者硬盘上的文件只在文章栏里一篇篇删
  if (workspace) return workspace.importLibrary(articles, versions);
  await idb.importLibrary(articles, versions, clear);
  return [];
};
