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
