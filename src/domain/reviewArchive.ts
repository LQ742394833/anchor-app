import type { Lang } from './types';
import { ensureMdFileName, joinDocRelPath, type DocEntry } from './docs';
import { resolveReviewDocTarget, type ReviewPeriod } from './review';

/**
 * 复盘归档计划：把当前周期的复盘报告写入知识库时的目标路径与缺失目录。
 *
 * 适用场景：复盘页「归档到知识库」按钮——先算出要补建哪些目录、目标文档是否已存在，
 * 由调用方决定是否走「覆盖更新」二次确认。
 *
 * 协作对象：`domain/review.ts` 的 `resolveReviewDocTarget`（决定目录层级与文件名）；
 * `tabs/ReviewTab.tsx` 调用本函数并据此调用 store 的 `createDocEntry` / `saveDocContent`。
 */
export interface ReviewArchivePlan {
  /** 目标目录相对路径，如 `复盘/周复盘` */
  folderRelPath: string;
  /** 尚不存在、需要按顺序补建的目录（从最外层到最内层） */
  missingDirs: string[];
  /** 目标文档文件名（含 `.md`） */
  fileName: string;
  /** 目标文档相对路径（相对 docs 根），如 `复盘/周复盘/2026-W52.md` */
  targetRelPath: string;
  /** 目标文档是否已存在于当前知识库索引 */
  exists: boolean;
}

/**
 * 计算复盘归档计划（纯函数，不触达 store 与网络）。
 * 目录层级由 `resolveReviewDocTarget` 决定，文件名取周期键并补齐 `.md`。
 */
export function planReviewArchive(
  period: ReviewPeriod,
  lang: Lang,
  docsTree: DocEntry[],
): ReviewArchivePlan {
  const { folderRelPath, baseTitle } = resolveReviewDocTarget(period, lang);
  const fileName = ensureMdFileName(baseTitle);
  const targetRelPath = joinDocRelPath(folderRelPath, fileName);

  const existingDirs = new Set(docsTree.filter((e) => e.isDir).map((e) => e.relPath));
  const segments = folderRelPath.split('/').filter(Boolean);
  const missingDirs: string[] = [];
  for (let i = 1; i <= segments.length; i += 1) {
    const dirPath = segments.slice(0, i).join('/');
    if (!existingDirs.has(dirPath)) missingDirs.push(dirPath);
  }

  const exists = docsTree.some((e) => !e.isDir && e.relPath === targetRelPath);
  return { folderRelPath, missingDirs, fileName, targetRelPath, exists };
}
