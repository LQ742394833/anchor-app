import {
  isActive,
  type Attachment,
  type Lang,
  type ViewKey,
  type WorkspaceData,
} from './types';
import { markdownToPlainText } from './markdown';
import { isStickyEmpty } from './stickies';
import { getTaskDisplayTitle } from './taskContent';

export interface SearchHit {
  id: string;
  kind: 'task' | 'project' | 'note' | 'sticky';
  view: ViewKey;
  entityId: string;
  title: string;
  subtitle: string;
  matchedAttachment?: string;
}

export interface SearchWorkspaceOptions {
  /** 需要排除的实体类型（例如移动端搜索不含桌面便签） */
  excludeKinds?: Array<SearchHit['kind']>;
}

const MARKDOWN_SYNTAX_HINT_RE = /[*_`#[\]()>~!-]/;
const KIND_ORDER: Array<SearchHit['kind']> = ['task', 'project', 'note', 'sticky'];
const DEFAULT_QUOTA: Record<SearchHit['kind'], number> = {
  task: 8,
  project: 4,
  note: 5,
  sticky: 3,
};

/** 在附件列表中检索命中关键字的附件名或链接 */
function findMatchingAttachment(atts: Attachment[] | undefined, q: string): string | undefined {
  if (!atts || !atts.length) return undefined;
  const hit = atts.find(
    (a) =>
      a.name.toLowerCase().includes(q) ||
      (a.url && a.url.toLowerCase().includes(q)),
  );
  return hit ? hit.name : undefined;
}

/** 按 4 类分桶配额合并命中并余量回填，避免单类大量命中挤占其余模块搜索结果 */
function mergeBucketsWithQuota(
  buckets: Record<SearchHit['kind'], SearchHit[]>,
  limit: number,
): SearchHit[] {
  if (limit <= 0) return [];
  const picked: Record<SearchHit['kind'], SearchHit[]> = {
    task: [],
    project: [],
    note: [],
    sticky: [],
  };
  const remainder: Record<SearchHit['kind'], SearchHit[]> = {
    task: [],
    project: [],
    note: [],
    sticky: [],
  };

  let total = 0;
  for (const kind of KIND_ORDER) {
    const arr = buckets[kind];
    const cap = DEFAULT_QUOTA[kind];
    const head = arr.slice(0, cap);
    picked[kind] = head;
    remainder[kind] = arr.slice(cap);
    total += head.length;
  }

  // 若总计超出 limit，按顺序裁剪；否则将剩余配额按轮询从各桶余量回填
  if (total < limit) {
    let remaining = limit - total;
    let progressed = true;
    while (remaining > 0 && progressed) {
      progressed = false;
      for (const kind of KIND_ORDER) {
        if (remaining <= 0) break;
        const nextItem = remainder[kind].shift();
        if (nextItem) {
          picked[kind].push(nextItem);
          remaining -= 1;
          progressed = true;
        }
      }
    }
  }

  const merged: SearchHit[] = [];
  for (const kind of KIND_ORDER) {
    merged.push(...picked[kind]);
  }
  return merged.slice(0, limit);
}

/** 跨模块即时搜索：单遍遍历任务统计并按 4 类分桶配额回填，支持中英双语副标题与类型过滤 */
export function searchWorkspace(
  data: WorkspaceData,
  rawQuery: string,
  limit = 30,
  lang: Lang = 'zh',
  options?: SearchWorkspaceOptions,
): SearchHit[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return [];

  const excluded = new Set(options?.excludeKinds ?? []);
  const buckets: Record<SearchHit['kind'], SearchHit[]> = {
    task: [],
    project: [],
    note: [],
    sticky: [],
  };
  const projects = data.projects.filter(isActive);
  const projMap = new Map(projects.map((p) => [p.id, p.name]));
  const taskCountByProj = new Map<string, number>();

  for (const t of data.tasks) {
    if (!isActive(t)) continue;
    if (t.projectId) {
      taskCountByProj.set(t.projectId, (taskCountByProj.get(t.projectId) || 0) + 1);
    }
    if (excluded.has('task')) continue;
    const attHit = findMatchingAttachment(t.attachments, q);
    const projName = t.projectId ? projMap.get(t.projectId) || '' : '';
    const displayTitle = getTaskDisplayTitle(t, lang);
    if (
      t.title.toLowerCase().includes(q) ||
      displayTitle.toLowerCase().includes(q) ||
      t.note.toLowerCase().includes(q) ||
      projName.toLowerCase().includes(q) ||
      attHit
    ) {
      let scheduleLabel = t.due || t.startDate || '';
      if (t.startDate && t.due && t.startDate !== t.due) {
        scheduleLabel = `${t.startDate} → ${t.due}`;
      }
      buckets.task.push({
        id: `task:${t.id}`,
        kind: 'task',
        view: 'tasks',
        entityId: t.id,
        title: displayTitle,
        subtitle: [scheduleLabel, projName].filter(Boolean).join(' · '),
        matchedAttachment: attHit,
      });
    }
  }

  if (!excluded.has('project')) {
    for (const p of projects) {
      if (p.name.toLowerCase().includes(q)) {
        const cnt = taskCountByProj.get(p.id) || 0;
        let projSub = '';
        if (cnt > 0) {
          projSub = lang === 'zh' ? `${cnt} 条待办` : `${cnt} tasks`;
        }
        buckets.project.push({
          id: `project:${p.id}`,
          kind: 'project',
          view: 'projects',
          entityId: p.id,
          title: p.name,
          subtitle: projSub,
        });
      }
    }
  }

  if (!excluded.has('note')) {
    for (const n of data.notes) {
      if (!isActive(n)) continue;
      const attHit = findMatchingAttachment(n.attachments, q);
      const tagStr = n.tags.join(' ');
      const rawMatched =
        n.text.toLowerCase().includes(q) || tagStr.toLowerCase().includes(q) || Boolean(attHit);
      let plain: string | null = null;
      let matched = rawMatched;
      if (!matched && MARKDOWN_SYNTAX_HINT_RE.test(n.text)) {
        plain = markdownToPlainText(n.text);
        matched = plain.toLowerCase().includes(q);
      }
      if (matched) {
        const resolvedPlain = plain ?? markdownToPlainText(n.text);
        const firstLine = resolvedPlain.split(/\r?\n/)[0] || resolvedPlain || n.text;
        buckets.note.push({
          id: `note:${n.id}`,
          kind: 'note',
          view: 'notes',
          entityId: n.id,
          title: firstLine.slice(0, 80),
          subtitle: n.tags.map((x) => `#${x}`).join(' '),
          matchedAttachment: attHit,
        });
      }
    }
  }

  if (!excluded.has('sticky')) {
    for (const s of data.stickies || []) {
      if (!isActive(s) || isStickyEmpty(s)) continue;
      const content = s.content || '';
      const rawMatched =
        s.title.toLowerCase().includes(q) || content.toLowerCase().includes(q);
      let plain: string | null = null;
      let matched = rawMatched;
      if (!matched && MARKDOWN_SYNTAX_HINT_RE.test(content)) {
        plain = markdownToPlainText(content);
        matched = plain.toLowerCase().includes(q);
      }
      if (matched) {
        const resolvedPlain = plain ?? markdownToPlainText(content);
        const lines = resolvedPlain
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        const fallbackTitle = lang === 'zh' ? '桌面便签' : 'Sticky Note';
        const displayTitle = s.title.trim() || lines[0] || fallbackTitle;
        const subtitle = s.title.trim()
          ? lines.join(' · ').slice(0, 80)
          : lines.slice(1).join(' · ').slice(0, 80);
        buckets.sticky.push({
          id: `sticky:${s.id}`,
          kind: 'sticky',
          view: 'stickies',
          entityId: s.id,
          title: displayTitle.slice(0, 80),
          subtitle,
        });
      }
    }
  }

  return mergeBucketsWithQuota(buckets, limit);
}

/** 移动端知识库文档检索候选：目录索引 + 已缓存正文（离线可搜） */
export interface DocSearchCandidate {
  relPath: string;
  name: string;
  isDir: boolean;
  /** 已缓存正文（未缓存时为空串，仅按标题/路径命中） */
  content?: string;
}

/** 知识库文档命中结果 */
export interface DocSearchHit {
  relPath: string;
  title: string;
  /** 命中位置说明（路径 / 正文片段） */
  subtitle: string;
  /** 命中来源：标题 / 路径 / 已缓存正文。用于界面提示「正文检索仅限已打开过的文档」 */
  matchedIn: 'title' | 'path' | 'content';
}

/**
 * 在知识库文档中检索：匹配文档名、路径与已缓存正文片段。
 * 独立于 `searchWorkspace`（后者只关心任务 / 项目 / 随手记 / 便签），
 * 结果按标题命中优先、正文命中其次排序，命中正文时截取上下文片段。
 */
export function searchDocs(
  candidates: DocSearchCandidate[],
  rawQuery: string,
  limit = 12,
): DocSearchHit[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return [];
  const hits: Array<DocSearchHit & { rank: number }> = [];
  for (const item of candidates) {
    if (item.isDir) continue;
    const baseName = item.name.replace(/\.(?:md|markdown|pdf|html?)$/i, '');
    const titleHit = baseName.toLowerCase().includes(q);
    const pathHit = item.relPath.toLowerCase().includes(q);
    const plain = item.content ? markdownToPlainText(item.content) : '';
    const contentIdx = plain ? plain.toLowerCase().indexOf(q) : -1;
    if (!titleHit && !pathHit && contentIdx < 0) continue;
    let subtitle = item.relPath;
    if (contentIdx >= 0) {
      const start = Math.max(0, contentIdx - 18);
      const raw = plain.slice(start, contentIdx + q.length + 34).replace(/\s+/g, ' ').trim();
      subtitle = `${start > 0 ? '…' : ''}${raw}${start + q.length + 34 < plain.length ? '…' : ''}`;
    }
    hits.push({
      relPath: item.relPath,
      title: baseName || item.name,
      subtitle,
      rank: titleHit ? 0 : contentIdx >= 0 ? 1 : 2,
      matchedIn: titleHit ? 'title' : contentIdx >= 0 ? 'content' : 'path',
    });
  }
  hits.sort((a, b) => a.rank - b.rank || a.relPath.localeCompare(b.relPath));
  return hits
    .slice(0, limit)
    .map(({ relPath, title, subtitle, matchedIn }) => ({ relPath, title, subtitle, matchedIn }));
}
