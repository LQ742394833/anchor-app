import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  FileCode2,
  FileText,
  Folder,
  FolderClosed,
  FolderOpen,
  FolderPlus,
  GripVertical,
  Link2,
  MoreVertical,
  Pencil,
  Plus,
  Search,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { useWorkbench } from '@/store/workbench';
import { formatClock, todayStr } from '@/domain/date';
import {
  buildDocTree,
  countFolderDocsMap,
  getBaseName,
  getParentRelPath,
  isHtmlDocPath,
  isMarkdownDocFile,
  isPdfDocPath,
  reorderDocSiblings,
  stripDocExtension,
  type DocEntry,
  type DocOrderMap,
  type DocTreeNode,
} from '@/domain/docs';
import { isMarkdownDocPath } from '@/domain/docSync';
import { DocReaderDrawer } from '@/components/DocReaderDrawer';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { BottomSheet, SheetHeader } from '@/components/sheet';

/** 长按进入拖拽的等待时长（触屏按住超过该时长才进入拖拽，避免与页面滚动冲突） */
const LONG_PRESS_MS = 380;
/** 触屏在进入拖拽前的移动容差（超过即视为滚动，取消长按） */
const TOUCH_CANCEL_PX = 8;
/** 鼠标进入拖拽的移动阈值 */
const MOUSE_DRAG_PX = 5;
/** 拖拽悬停在折叠目录上多少毫秒后自动展开 */
const AUTO_EXPAND_MS = 550;
/** 拖拽时自动滚动的边缘感应高度 */
const AUTOSCROLL_EDGE_PX = 64;
/** 拖拽幽灵估算高度（px）：用于把幽灵纵向钳制在视口内，避免拖到屏幕上下边缘时被裁掉 */
const GHOST_ESTIMATED_HEIGHT = 38;
/** 拖拽幽灵距视口上下边缘的最小留白（px） */
const GHOST_VIEWPORT_MARGIN = 8;

/** 把幽灵的纵向位置钳制在视口内（顶部留出安全区，底部不超出屏幕） */
function clampGhostTop(rawTop: number): number {
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const maxTop = Math.max(GHOST_VIEWPORT_MARGIN, vh - GHOST_ESTIMATED_HEIGHT - GHOST_VIEWPORT_MARGIN);
  return Math.max(GHOST_VIEWPORT_MARGIN, Math.min(rawTop, maxTop));
}

/**
 * 拖拽落点意图：移入目录内部，或插入到兄弟节点前/后。
 * before/after 附带插入线的视口坐标（lineY 为横线中心纵坐标，lineLeft/lineWidth 对齐目标行宽度），
 * 由 computeIntent 根据目标行 getBoundingClientRect 实时计算，滚动时同步刷新。
 */
type DropIntent =
  | { kind: 'inside'; dirRelPath: string }
  | {
      kind: 'before' | 'after';
      targetRelPath: string;
      parentDir: string;
      lineY: number;
      lineLeft: number;
      lineWidth: number;
    };

/** 拖起状态（用于渲染跟随手指的幽灵与高亮） */
interface DragState {
  srcRelPath: string;
  srcName: string;
  srcIsDir: boolean;
  /** 幽灵元素固定的横向位置（px，视口坐标）：拖起时取原行左边缘，拖拽全程不再左右移动 */
  left: number;
  /** 幽灵宽度（px）：与原行一致，拖起时正压在原始行上 */
  width: number;
  /** 幽灵左内边距（px）：沿用原行缩进，使图标与文字和原行对齐 */
  padLeft: number;
  /** 手指/指针相对幽灵顶部的抓取偏移（px）：拖动时保持恒定，仅随上下移动 */
  grabOffsetY: number;
  /** 指针当前纵坐标 */
  y: number;
}

/** 知识库输入弹窗（新建文档 / 新建目录 / 重命名） */
type PromptState =
  | { kind: 'newDoc'; parentDir: string }
  | { kind: 'newDir'; parentDir: string }
  | { kind: 'rename'; entry: DocEntry };

/**
 * 知识库页（Phase 2：目录树 + 按需阅读/编辑；Phase 2.1：长按拖拽排序与跨目录移动；Phase 3：文档管理）：
 * - 随同步把远端 `docs/**` 的目录索引写入本地（`docsTree`），按自定义顺序（`meta.docOrder`）展示目录树；
 * - 支持逐级展开/收起、一键全部展开/收起与按文件名/路径筛选；
 * - 长按（触屏约 380ms）目录或文件进入拖拽：拖到兄弟节点上/下半区调整顺序（写入 `meta.docOrder`），
 *   拖到目录中部或拖到折叠目录上悬停自动展开后放入，即移动文件或整个目录到目标目录
 *   （经 `moveDocEntry` 走 Gitee 内容接口「新路径写入 → 旧路径删除」并重写全库相对链接）；
 * - 行尾 `⋯` 打开操作面板：收藏置顶、重命名、创建副本、复制引用链接、在此新建、删除；
 * - 头部「＋新建」可在根目录新建文档或目录；收藏置顶文档在顶部单独成区展示；
 * - 点击 Markdown/PDF/HTML 文档打开阅读抽屉（仅 Markdown 可编辑，HTML 以 sandbox 禁用脚本预览）。
 */
export function KnowledgeTab(props: {
  /** 外部（全局搜索）请求打开的文档；通过 requestId 允许多次打开同一篇 */
  openRequest?: { relPath: string; seq: number } | null;
}) {
  const docsTree = useWorkbench((s) => s.docsTree);
  const workspace = useWorkbench((s) => s.workspace);
  const syncState = useWorkbench((s) => s.syncState);
  const syncConfig = useWorkbench((s) => s.syncConfig);
  const pinnedDocs = useWorkbench((s) => s.pinnedDocs);
  const showToast = useWorkbench((s) => s.showToast);
  const updateDocOrder = useWorkbench((s) => s.updateDocOrder);
  const moveDocEntry = useWorkbench((s) => s.moveDocEntry);
  const deleteDocEntry = useWorkbench((s) => s.deleteDocEntry);
  const createDocEntry = useWorkbench((s) => s.createDocEntry);
  const renameDocEntry = useWorkbench((s) => s.renameDocEntry);
  const duplicateDocEntry = useWorkbench((s) => s.duplicateDocEntry);
  const togglePinDoc = useWorkbench((s) => s.togglePinDoc);
  const copyDocRefLink = useWorkbench((s) => s.copyDocRefLink);
  const [query, setQuery] = useState('');
  /** 当前打开的文档 relPath（null 表示未打开阅读抽屉） */
  const [readingRelPath, setReadingRelPath] = useState<string | null>(null);
  /** 待删除目标（操作菜单选定后弹确认框） */
  const [deleteTarget, setDeleteTarget] = useState<{ relPath: string; name: string; isDir: boolean; fileCount: number } | null>(null);
  const [deleting, setDeleting] = useState(false);
  /** 行尾 `⋯` 打开的操作面板目标 */
  const [actionEntry, setActionEntry] = useState<DocEntry | null>(null);
  /** 新建 / 重命名输入弹窗 */
  const [prompt, setPrompt] = useState<PromptState | null>(null);
  const [promptValue, setPromptValue] = useState('');
  const [promptBusy, setPromptBusy] = useState(false);
  /** 「＋新建」二级选择面板 */
  const [creatorOpen, setCreatorOpen] = useState(false);
  /** 正在执行副本/重命名等远端写操作 */
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState<Record<string, boolean>>(() => {
    try {
      const raw = window.localStorage.getItem('anchor_kb_expanded_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed as Record<string, boolean>;
      }
    } catch {
      // 忽略损坏的展开状态缓存
    }
    return {};
  });
  const [drag, setDrag] = useState<DragState | null>(null);
  const [dropIntent, setDropIntent] = useState<DropIntent | null>(null);
  const [moving, setMoving] = useState(false);

  const listRef = useRef<HTMLDivElement | null>(null);
  const expandedRef = useRef(expanded);
  expandedRef.current = expanded;
  const docsTreeRef = useRef(docsTree);
  docsTreeRef.current = docsTree;
  const docOrderRef = useRef<DocOrderMap>(workspace.meta.docOrder ?? {});
  docOrderRef.current = workspace.meta.docOrder ?? {};
  /** 拖拽结束后的短时间标记，避免拖拽松手触发行的点击 */
  const justDraggedRef = useRef(false);
  const movingRef = useRef(false);
  movingRef.current = moving;

  // 展开状态本地持久化，切 Tab / 刷新后仍保持
  useEffect(() => {
    try {
      window.localStorage.setItem('anchor_kb_expanded_v1', JSON.stringify(expanded));
    } catch {
      // 隐私模式等写入失败时忽略
    }
  }, [expanded]);

  const configured = !!syncConfig.repo.trim() && !!syncConfig.token.trim();
  const today = todayStr();

  /** 远端目录索引里的真实文件 */
  const files = useMemo(() => docsTree.filter((d) => !d.isDir), [docsTree]);

  /** 目录树（文件夹在前，同层按 docOrder 自定义顺序，未记录的按自然序）与每个文件夹的文档数 */
  const tree = useMemo(
    () => buildDocTree(docsTree, 'manual', workspace.meta.docOrder),
    [docsTree, workspace.meta.docOrder],
  );
  const folderCounts = useMemo(() => countFolderDocsMap(docsTree), [docsTree]);
  const dirPaths = useMemo(() => docsTree.filter((d) => d.isDir).map((d) => d.relPath), [docsTree]);

  const allExpanded = dirPaths.length > 0 && dirPaths.every((p) => expanded[p]);

  const toggleDir = useCallback((relPath: string) => {
    setExpanded((prev) => ({ ...prev, [relPath]: !prev[relPath] }));
  }, []);

  const toggleAll = useCallback(() => {
    if (allExpanded) {
      setExpanded({});
      return;
    }
    const next: Record<string, boolean> = {};
    for (const p of dirPaths) next[p] = true;
    setExpanded(next);
  }, [allExpanded, dirPaths]);

  /** 展开目标目录及其所有祖先目录，保证移动后的节点立即可见 */
  const expandAncestors = useCallback((dirPath: string) => {
    if (!dirPath) return;
    setExpanded((prev) => {
      const next = { ...prev };
      let cur = dirPath;
      while (cur) {
        next[cur] = true;
        cur = getParentRelPath(cur);
      }
      return next;
    });
  }, []);

  /** 筛选结果（扁平列出命中文件，不保留目录层级） */
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return files.filter(
      (f) => f.name.toLowerCase().includes(q) || f.relPath.toLowerCase().includes(q),
    );
  }, [files, query]);

  /** 按当前展开状态把目录树摊平成可见行 */
  const visibleRows = useMemo(() => {
    const out: Array<{ node: DocTreeNode; depth: number }> = [];
    const walk = (nodes: DocTreeNode[], depth: number) => {
      for (const node of nodes) {
        out.push({ node, depth });
        if (node.entry.isDir && expanded[node.entry.relPath] && node.children.length > 0) {
          walk(node.children, depth + 1);
        }
      }
    };
    walk(tree, 0);
    return out;
  }, [tree, expanded]);

  const searching = query.trim().length > 0;
  // 只要本地已有目录索引就展示目录树（未配置同步时也允许浏览已同步的索引）
  const renderEmpty = files.length === 0;

  /** 打开文档：Markdown / PDF / HTML 统一进入阅读抽屉（PDF/HTML 只读预览，HTML 禁用脚本） */
  const openDoc = useCallback((relPath: string) => {
    if (isMarkdownDocPath(relPath) || isPdfDocPath(relPath) || isHtmlDocPath(relPath)) {
      setReadingRelPath(relPath);
      return;
    }
    showToast('暂不支持预览该类型文件', 'err');
  }, [showToast]);

  /** 外部请求打开文档（全局搜索跳转）：定位到该文档并展开其祖先目录 */
  const openRequestSeq = props.openRequest?.seq ?? 0;
  const openRequestPath = props.openRequest?.relPath ?? '';
  useEffect(() => {
    if (!openRequestSeq || !openRequestPath) return;
    const parent = getParentRelPath(openRequestPath);
    if (parent) expandAncestors(parent);
    setQuery('');
    setReadingRelPath(openRequestPath);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 仅随外部请求序号变化触发
  }, [openRequestSeq]);

  /** 同目录内调整顺序（拖到兄弟节点前/后） */
  const applyReorder = useCallback(
    (
      parentDir: string,
      movedRelPath: string,
      targetRelPath: string,
      position: 'before' | 'after',
    ) => {
      const next = reorderDocSiblings(
        docsTreeRef.current,
        docOrderRef.current,
        parentDir,
        movedRelPath,
        targetRelPath,
        position,
      );
      if (next === docOrderRef.current) return;
      updateDocOrder(next);
    },
    [updateDocOrder],
  );

  /** 跨目录移动（文件或整个目录），完成后展开目标目录并同步当前阅读路径 */
  const applyMove = useCallback(
    async (
      srcRelPath: string,
      targetDir: string,
      insertHint?: { targetRelPath: string; position: 'before' | 'after' },
    ) => {
      if (movingRef.current) return;
      setMoving(true);
      const srcEntry = docsTreeRef.current.find((e) => e.relPath === srcRelPath);
      const srcIsDir = !!srcEntry?.isDir;
      try {
        showToast(`正在移动「${srcEntry?.name ?? srcRelPath}」…`);
        const res = await moveDocEntry(srcRelPath, targetDir, insertHint);
        if (!res.ok) {
          showToast(`移动失败：${res.error ?? '未知错误'}`, 'err');
          return;
        }
        expandAncestors(targetDir);
        setReadingRelPath((prev) => {
          if (!prev) return prev;
          if (prev === srcRelPath) return res.newRelPath;
          if (srcIsDir && prev.startsWith(`${srcRelPath}/`)) {
            return `${res.newRelPath}/${prev.slice(srcRelPath.length + 1)}`;
          }
          return prev;
        });
        if (res.cleanupFailed > 0) {
          showToast(
            `已移动，但有 ${res.cleanupFailed} 个旧路径暂未清理，将在下次同步自动补删`,
            'err',
          );
        } else if (res.rewrittenCount > 0) {
          showToast(`已移动到目标目录，并同步更新 ${res.rewrittenCount} 篇文档的相互链接`);
        } else {
          showToast('已移动到目标目录');
        }
      } finally {
        setMoving(false);
      }
    },
    [expandAncestors, moveDocEntry, showToast],
  );

  /** 依据落点计算拖拽意图（行内上下 25% 为插入前后、文件夹中部或文件拖到文件夹为移入内部） */
  const computeIntent = useCallback(
    (clientX: number, clientY: number, entry: DocEntry): DropIntent | null => {
      const container = listRef.current;
      if (!container) return null;
      const el = document.elementFromPoint(clientX, clientY) as HTMLElement | null;
      if (!el) return null;
      const rowEl = el.closest('[data-doc-row-path]') as HTMLElement | null;
      const srcParent = getParentRelPath(entry.relPath);

      if (rowEl && container.contains(rowEl)) {
        const targetRelPath = rowEl.dataset.docRowPath || '';
        const targetIsDir = rowEl.dataset.docRowDir === '1';
        if (!targetRelPath || targetRelPath === entry.relPath) return null;
        if (entry.isDir && targetRelPath.startsWith(`${entry.relPath}/`)) return null;

        const rect = rowEl.getBoundingClientRect();
        const ratio = (clientY - rect.top) / Math.max(1, rect.height);
        const targetParent = getParentRelPath(targetRelPath);
        // 插入线几何信息：横线贴目标行的上边缘或下边缘，宽度与目标行一致
        const lineAt = (kind: 'before' | 'after') => ({
          kind,
          targetRelPath,
          parentDir: targetParent,
          lineY: kind === 'before' ? rect.top : rect.bottom,
          lineLeft: rect.left,
          lineWidth: rect.width,
        });

        if (targetIsDir) {
          if (entry.isDir) {
            if (ratio < 0.25) return lineAt('before');
            if (ratio > 0.75) return lineAt('after');
            return { kind: 'inside', dirRelPath: targetRelPath };
          }
          // 拖文件经过文件夹行时一律视为移入该文件夹
          return { kind: 'inside', dirRelPath: targetRelPath };
        }

        // 落点是文件行
        if (!entry.isDir) {
          // 同目录文件之间、或跨目录拖到文件上：都插入到该文件前/后（跨目录时同时移动到文件所在目录）
          return lineAt(ratio < 0.5 ? 'before' : 'after');
        }
        // 拖动文件夹到其它目录的文件上：移入该文件所在目录（不插入到文件之间，目录始终成组在前）
        if (targetParent !== srcParent) {
          if (!targetParent.startsWith(`${entry.relPath}/`)) {
            return { kind: 'inside', dirRelPath: targetParent };
          }
        }
        return null;
      }

      // 落在列表空白区域：非根目录节点可拖到空白处移回根目录
      if (container.contains(el) && srcParent !== '') {
        return { kind: 'inside', dirRelPath: '' };
      }
      return null;
    },
    [],
  );

  /**
   * 行的指针按下处理：触屏长按 380ms 进入拖拽（期间移动超过 8px 视为滚动），
   * 鼠标按下后移动超过 5px 即进入拖拽。
   */
  const handleRowPointerDown = useCallback(
    (e: React.PointerEvent<HTMLElement>, entry: DocEntry) => {
      if (movingRef.current || searching) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (drag) return;

      const startX = e.clientX;
      const startY = e.clientY;
      const isMouse = e.pointerType === 'mouse';
      // 记录被按下的行元素：拖起时据此确定幽灵的横向位置与宽度，让幽灵贴住原行而不是偏到手指右侧
      const rowEl = e.currentTarget as HTMLElement;
      let activated = false;
      let latestIntent: DropIntent | null = null;
      let longPressTimer: ReturnType<typeof setTimeout> | null = null;
      let autoExpandTimer: ReturnType<typeof setTimeout> | null = null;
      let autoExpandTarget: string | null = null;
      let rafId: number | null = null;
      const pointerRef = { x: startX, y: startY };

      const clearAutoExpand = () => {
        if (autoExpandTimer) clearTimeout(autoExpandTimer);
        autoExpandTimer = null;
        autoExpandTarget = null;
      };

      const scheduleAutoExpand = (dirPath: string) => {
        if (!dirPath || expandedRef.current[dirPath]) {
          clearAutoExpand();
          return;
        }
        if (autoExpandTarget === dirPath) return;
        clearAutoExpand();
        autoExpandTarget = dirPath;
        autoExpandTimer = setTimeout(() => {
          setExpanded((prev) => ({ ...prev, [dirPath]: true }));
          autoExpandTimer = null;
        }, AUTO_EXPAND_MS);
      };

      const touchMoveBlocker = (ev: TouchEvent) => {
        if (activated) ev.preventDefault();
      };

      const onContextMenu = (ev: Event) => {
        if (activated) ev.preventDefault();
      };

      const onKeyDown = (ev: KeyboardEvent) => {
        if (ev.key === 'Escape') cancelDrag();
      };

      const autoScrollTick = () => {
        if (!activated) return;
        const container = listRef.current;
        if (container) {
          const rect = container.getBoundingClientRect();
          const y = pointerRef.y;
          let delta = 0;
          if (y < rect.top + AUTOSCROLL_EDGE_PX) {
            delta = -Math.ceil(((rect.top + AUTOSCROLL_EDGE_PX - y) / AUTOSCROLL_EDGE_PX) * 10);
          } else if (y > rect.bottom - AUTOSCROLL_EDGE_PX) {
            delta = Math.ceil(((y - (rect.bottom - AUTOSCROLL_EDGE_PX)) / AUTOSCROLL_EDGE_PX) * 10);
          }
          if (delta !== 0) {
            container.scrollTop += delta;
            // 滚动后重新计算落点，避免松手时意图滞后
            const intent = computeIntent(pointerRef.x, pointerRef.y, entry);
            latestIntent = intent;
            setDropIntent(intent);
          }
        }
        rafId = requestAnimationFrame(autoScrollTick);
      };

      const activate = (y: number) => {
        activated = true;
        if (longPressTimer) {
          clearTimeout(longPressTimer);
          longPressTimer = null;
        }
        try {
          if (typeof navigator !== 'undefined' && 'vibrate' in navigator) navigator.vibrate?.(8);
        } catch {
          // 部分浏览器不支持震动，忽略
        }
        document.body.style.userSelect = 'none';
        document.body.style.webkitUserSelect = 'none';
        document.addEventListener('touchmove', touchMoveBlocker, { passive: false });
        window.addEventListener('contextmenu', onContextMenu, { passive: false });
        window.addEventListener('keydown', onKeyDown);
        const rect = rowEl.getBoundingClientRect();
        const vw = typeof window !== 'undefined' ? window.innerWidth : 390;
        const ghostWidth = Math.min(rect.width, vw - 16);
        const rowPadLeft = parseFloat(getComputedStyle(rowEl).paddingLeft) || 12;
        setDrag({
          srcRelPath: entry.relPath,
          srcName: entry.isDir ? entry.name : stripDocExtension(entry.name),
          srcIsDir: entry.isDir,
          left: Math.max(8, Math.min(rect.left, vw - ghostWidth - 8)),
          width: ghostWidth,
          padLeft: rowPadLeft,
          grabOffsetY: Math.max(0, Math.min(y - rect.top, rect.height)),
          y,
        });
        rafId = requestAnimationFrame(autoScrollTick);
      };

      const cleanup = () => {
        if (longPressTimer) clearTimeout(longPressTimer);
        longPressTimer = null;
        clearAutoExpand();
        if (rafId !== null) cancelAnimationFrame(rafId);
        rafId = null;
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', onPointerCancel);
        window.removeEventListener('keydown', onKeyDown);
        document.removeEventListener('touchmove', touchMoveBlocker);
        window.removeEventListener('contextmenu', onContextMenu);
        document.body.style.userSelect = '';
        document.body.style.webkitUserSelect = '';
        setDrag(null);
        setDropIntent(null);
      };

      const cancelDrag = () => {
        const wasActive = activated;
        cleanup();
        if (wasActive) {
          justDraggedRef.current = true;
          setTimeout(() => {
            justDraggedRef.current = false;
          }, 300);
        }
      };

      const onPointerMove = (ev: PointerEvent) => {
        if (!activated) {
          const dist = Math.hypot(ev.clientX - startX, ev.clientY - startY);
          if (isMouse) {
            if (dist < MOUSE_DRAG_PX) return;
            if (longPressTimer) {
              clearTimeout(longPressTimer);
              longPressTimer = null;
            }
            activate(ev.clientY);
          } else {
            // 触屏：等待长按期间手指移动即视为滚动，取消本次拖拽
            if (dist > TOUCH_CANCEL_PX) cleanup();
            return;
          }
        }
        pointerRef.x = ev.clientX;
        pointerRef.y = ev.clientY;
        // 幽灵横向固定，只跟随手指上下移动
        setDrag((prev) => (prev ? { ...prev, y: ev.clientY } : prev));
        const intent = computeIntent(ev.clientX, ev.clientY, entry);
        latestIntent = intent;
        setDropIntent(intent);
        if (intent && intent.kind === 'inside' && intent.dirRelPath) {
          scheduleAutoExpand(intent.dirRelPath);
        } else {
          clearAutoExpand();
        }
      };

      const onPointerCancel = () => {
        cancelDrag();
      };

      const onPointerUp = () => {
        const wasActive = activated;
        const finalIntent = latestIntent;
        cleanup();
        if (!wasActive) return;
        justDraggedRef.current = true;
        setTimeout(() => {
          justDraggedRef.current = false;
        }, 300);
        if (!finalIntent) return;
        const srcParent = getParentRelPath(entry.relPath);
        if (finalIntent.kind === 'inside') {
          if (finalIntent.dirRelPath === srcParent) return;
          void applyMove(entry.relPath, finalIntent.dirRelPath);
        } else if (srcParent === finalIntent.parentDir) {
          applyReorder(finalIntent.parentDir, entry.relPath, finalIntent.targetRelPath, finalIntent.kind);
        } else {
          void applyMove(entry.relPath, finalIntent.parentDir, {
            targetRelPath: finalIntent.targetRelPath,
            position: finalIntent.kind,
          });
        }
      };

      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerCancel);
      window.addEventListener('keydown', onKeyDown);

      if (!isMouse) {
        longPressTimer = setTimeout(() => activate(startY), LONG_PRESS_MS);
      }
    },
    [applyMove, applyReorder, computeIntent, drag, searching],
  );

  /** 点击行时的防拖拽误触保护 */
  const handleRowClick = useCallback((action: () => void) => {
    if (justDraggedRef.current) return;
    action();
  }, []);

  /** 计算删除目标的影响范围（文件数）并弹出确认框 */
  const requestDelete = useCallback(
    (entry: DocEntry) => {
      if (movingRef.current || deleting) return;
      const fileCount = entry.isDir
        ? docsTreeRef.current.filter(
            (d) => !d.isDir && d.relPath.startsWith(`${entry.relPath}/`),
          ).length
        : 1;
      setDeleteTarget({
        relPath: entry.relPath,
        name: entry.isDir ? entry.name : stripDocExtension(entry.name),
        isDir: entry.isDir,
        fileCount,
      });
    },
    [deleting],
  );

  /** 确认删除：调用 store 删除远端与本地索引，成功后就地提示 */
  const confirmDelete = useCallback(async () => {
    const target = deleteTarget;
    if (!target || deleting) return;
    setDeleteTarget(null);
    setDeleting(true);
    try {
      const res = await deleteDocEntry(target.relPath, target.isDir);
      if (!res.ok) {
        showToast(`删除失败：${res.error ?? '未知错误'}`, 'err');
        return;
      }
      setReadingRelPath((prev) => {
        if (!prev) return prev;
        if (prev === target.relPath) return null;
        if (target.isDir && prev.startsWith(`${target.relPath}/`)) return null;
        return prev;
      });
      if (res.cleanupFailed > 0 || res.error) {
        showToast(res.error ?? `已删除，但有 ${res.cleanupFailed} 个旧路径暂未清理`, 'err');
      } else {
        showToast(
          target.isDir
            ? `已删除目录「${target.name}」（${res.deletedCount} 篇文档）`
            : `已删除「${target.name}」`,
        );
      }
    } finally {
      setDeleting(false);
    }
  }, [deleteDocEntry, deleteTarget, deleting, showToast]);

  /** 收藏置顶分区：仅展示仍存在于目录索引中的文档（按收藏顺序） */
  const pinnedEntries = useMemo(() => {
    if (pinnedDocs.length === 0) return [];
    const byRel = new Map(files.map((f) => [f.relPath, f]));
    return pinnedDocs
      .map((p) => byRel.get(p))
      .filter((e): e is DocEntry => !!e && !e.isDir);
  }, [pinnedDocs, files]);

  /** 打开操作面板（行尾 `⋯`） */
  const draggingRef = useRef(false);
  draggingRef.current = !!drag;
  const openActions = useCallback((entry: DocEntry) => {
    if (movingRef.current || draggingRef.current) return;
    setActionEntry(entry);
  }, []);

  /** 打开输入弹窗（新建文档 / 新建目录 / 重命名） */
  const openPrompt = useCallback((next: PromptState) => {
    setActionEntry(null);
    setCreatorOpen(false);
    setPrompt(next);
    if (next.kind === 'rename') {
      const e = next.entry;
      setPromptValue(e.isDir ? e.name : stripDocExtension(e.name));
    } else {
      setPromptValue('');
    }
  }, []);

  /** 提交输入弹窗：新建文档 / 新建目录 / 重命名 */
  const submitPrompt = useCallback(async () => {
    const target = prompt;
    if (!target || promptBusy) return;
    const raw = promptValue.trim();
    if (!raw) {
      showToast('请输入名称', 'err');
      return;
    }
    setPromptBusy(true);
    try {
      if (target.kind === 'rename') {
        const entry = target.entry;
        const res = await renameDocEntry(entry.relPath, raw);
        if (!res.ok) {
          showToast(`重命名失败：${res.error ?? '未知错误'}`, 'err');
          return;
        }
        const parent = getParentRelPath(res.newRelPath);
        if (parent) expandAncestors(parent);
        setReadingRelPath((prev) => {
          if (!prev) return prev;
          if (prev === entry.relPath) return res.newRelPath;
          if (entry.isDir && prev.startsWith(`${entry.relPath}/`)) {
            return `${res.newRelPath}/${prev.slice(entry.relPath.length + 1)}`;
          }
          return prev;
        });
        setPrompt(null);
        showToast(`已重命名为「${stripDocExtension(getBaseName(res.newRelPath))}」`);
        return;
      }
      const kind = target.kind === 'newDoc' ? 'doc' : 'dir';
      const res = await createDocEntry(target.parentDir, raw, kind);
      if (!res.ok) {
        showToast(`新建失败：${res.error ?? '未知错误'}`, 'err');
        return;
      }
      if (target.parentDir) expandAncestors(target.parentDir);
      setPrompt(null);
      if (kind === 'doc') {
        setReadingRelPath(res.relPath);
        showToast(`已新建文档「${stripDocExtension(getBaseName(res.relPath))}」`);
      } else {
        showToast(`已新建目录「${getBaseName(res.relPath)}」`);
      }
    } finally {
      setPromptBusy(false);
    }
  }, [createDocEntry, expandAncestors, prompt, promptBusy, promptValue, renameDocEntry, showToast]);

  /** 创建副本（仅 Markdown） */
  const requestDuplicate = useCallback(
    async (entry: DocEntry) => {
      if (busy) return;
      setActionEntry(null);
      setBusy(true);
      try {
        const res = await duplicateDocEntry(entry.relPath);
        if (!res.ok) {
          showToast(`创建副本失败：${res.error ?? '未知错误'}`, 'err');
          return;
        }
        const parent = getParentRelPath(res.newRelPath);
        if (parent) expandAncestors(parent);
        showToast(`已创建副本「${stripDocExtension(getBaseName(res.newRelPath))}」`);
      } finally {
        setBusy(false);
      }
    },
    [busy, duplicateDocEntry, expandAncestors, showToast],
  );

  /** 复制引用链接 */
  const requestCopyRefLink = useCallback(
    async (entry: DocEntry) => {
      setActionEntry(null);
      // 当前正在阅读且非同一文档时，链接相对当前文档生成，粘贴后可直接跳转
      const base = readingRelPath && readingRelPath !== entry.relPath ? readingRelPath : '';
      const res = await copyDocRefLink(entry.relPath, base);
      if (!res.ok && !res.link) {
        showToast('生成引用链接失败', 'err');
      }
    },
    [copyDocRefLink, readingRelPath, showToast],
  );

  /** 切换收藏（提示文案按切换前的状态决定） */
  const requestTogglePin = useCallback(
    async (entry: DocEntry) => {
      const wasPinned = pinnedDocs.includes(entry.relPath);
      setActionEntry(null);
      await togglePinDoc(entry.relPath);
      showToast(wasPinned ? '已取消收藏' : '已收藏并置顶');
    },
    [pinnedDocs, showToast, togglePinDoc],
  );

  /** 行样式：拖拽落点高亮（插入线目标行淡底色 / 移入高亮描边）与拖起源半透明 */
  const rowDragStyle = useCallback(
    (relPath: string): React.CSSProperties => {
      if (!drag) return {};
      if (drag.srcRelPath === relPath) return { opacity: 0.4 };
      if (!dropIntent) return {};
      if (dropIntent.kind === 'inside') {
        return dropIntent.dirRelPath === relPath
          ? {
              background: 'var(--accent-soft)',
              boxShadow: 'inset 0 0 0 1.5px var(--accent)',
              borderRadius: 8,
            }
          : {};
      }
      if (dropIntent.targetRelPath !== relPath) return {};
      // 插入目标行：淡 accent 底色强化落点（横线由独立的插入指示层绘制，更醒目）
      return { background: 'var(--accent-soft)', borderRadius: 8 };
    },
    [drag, dropIntent],
  );

  /**
   * 插入指示线几何信息：仅当落点为 before/after 时非空。
   * 采用 fixed 定位并按视口坐标绘制，横线不随卡片圆角/内边距被裁剪，视觉上与 PC 端贯穿整行的横线一致。
   */
  const insertLine =
    drag && dropIntent && dropIntent.kind !== 'inside'
      ? { y: dropIntent.lineY, left: dropIntent.lineLeft, width: dropIntent.lineWidth }
      : null;

  /** 空白区域（根目录）作为落点的提示高亮 */
  const rootDropActive = !!drag && !!dropIntent && dropIntent.kind === 'inside' && dropIntent.dirRelPath === '';

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      {/* 头部：搜索 + 同步目录状态 + 展开控制 */}
      <div
        style={{
          padding: '10px 16px 8px',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
          flexShrink: 0,
        }}
      >
        {/* 搜索筛选 + ＋新建：新建按钮固定在右侧，窄屏下只压缩输入框 */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div style={{ position: 'relative', flex: 1, minWidth: 0 }}>
            <span
              style={{
                position: 'absolute',
                left: 12,
                top: '50%',
                transform: 'translateY(-50%)',
                color: 'var(--text-3)',
                display: 'flex',
              }}
            >
              <Search size={16} strokeWidth={2} />
            </span>
            <input
              className="ap-input"
              style={{ paddingLeft: 36, paddingRight: 32, paddingTop: 8, paddingBottom: 8, width: '100%' }}
              placeholder="筛选知识库文档（文件名 / 路径）…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="筛选知识库目录"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="清空筛选"
                style={{
                  position: 'absolute',
                  right: 10,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  border: 0,
                  background: 'transparent',
                  color: 'var(--text-3)',
                  display: 'flex',
                  cursor: 'pointer',
                }}
              >
                <X size={15} strokeWidth={2} />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => setCreatorOpen(true)}
            aria-label="新建文档或目录"
            className="ap-tap"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 3,
              flexShrink: 0,
              padding: '9px 12px',
              borderRadius: 10,
              border: 0,
              background: 'var(--accent)',
              color: 'var(--accent-ink)',
              fontSize: 'calc(12.5px * var(--fs))',
              fontWeight: 600,
              cursor: 'pointer',
              whiteSpace: 'nowrap',
            }}
          >
            <Plus size={15} strokeWidth={2.4} />
            新建
          </button>
        </div>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            fontSize: 'calc(12px * var(--fs))',
            color: 'var(--text-3)',
            minHeight: 24,
          }}
        >
          <BookOpen size={14} strokeWidth={2} style={{ flexShrink: 0 }} />
          <span style={{ flex: 1, minWidth: 0 }}>
            {!configured
              ? '尚未配置同步：知识库目录需从 Gitee 仓库同步获取'
              : syncState.lastSyncAt
                ? `目录索引同步于 ${formatClock(syncState.lastSyncAt, 'zh', today)} · 共 ${files.length} 篇`
                : '尚未同步：完成一次同步后可在此浏览目录索引'}
          </span>
          {!searching && dirPaths.length > 0 && (
            <button
              type="button"
              onClick={toggleAll}
              aria-label={allExpanded ? '收起全部文件夹' : '展开全部文件夹'}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                border: 0,
                padding: '4px 8px',
                borderRadius: 8,
                background: 'var(--bg-subtle)',
                color: 'var(--text-2)',
                fontSize: 'calc(11.5px * var(--fs))',
                cursor: 'pointer',
                flexShrink: 0,
              }}
            >
              {allExpanded ? (
                <ChevronsDownUp size={13} strokeWidth={2} />
              ) : (
                <ChevronsUpDown size={13} strokeWidth={2} />
              )}
              {allExpanded ? '收起全部' : '展开全部'}
            </button>
          )}
        </div>
        {!searching && files.length > 0 && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 5,
              fontSize: 'calc(11px * var(--fs))',
              color: 'var(--text-4)',
            }}
          >
            <GripVertical size={12} strokeWidth={2} style={{ flexShrink: 0 }} />
            <span>长按目录或文件拖拽：拖到上下边缘调整顺序，拖到目录上移动</span>
          </div>
        )}
      </div>

      <div
        ref={listRef}
        className="m-scroll"
        style={{ flex: 1, overflowY: 'auto', padding: '0 16px 112px', touchAction: drag ? 'none' : 'auto' }}
      >
        {renderEmpty ? (
          <div
            style={{
              padding: '56px 0',
              textAlign: 'center',
              fontSize: 'calc(13.5px * var(--fs))',
              lineHeight: 1.8,
              color: 'var(--text-3)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 8, color: 'var(--text-4)' }}>
              <FolderClosed size={28} strokeWidth={1.6} />
            </div>
            {configured
              ? '已配置同步但暂无目录索引，点击右上角刷新执行一次同步'
              : '尚未配置 Gitee 同步，或仓库 docs/ 下暂无 Markdown/PDF 文档'}
          </div>
        ) : searching ? (
          filtered.length === 0 ? (
            <div
              style={{
                padding: '56px 0',
                textAlign: 'center',
                fontSize: 'calc(13.5px * var(--fs))',
                color: 'var(--text-3)',
              }}
            >
              未找到匹配的文档名
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {filtered.map((d) => {
                const isMd = isMarkdownDocFile(d.name);
                const isHtml = isHtmlDocPath(d.name);
                return (
                  <button
                    key={d.relPath}
                    type="button"
                    onClick={() => openDoc(d.relPath)}
                    className="ap-card"
                    style={{
                      padding: '12px 14px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      textAlign: 'left',
                      cursor: 'pointer',
                      border: '0.5px solid var(--line)',
                    }}
                  >
                    <span
                      style={{
                        width: 36,
                        height: 36,
                        borderRadius: 10,
                        display: 'grid',
                        placeItems: 'center',
                        flexShrink: 0,
                        background: isMd
                          ? 'var(--accent-soft)'
                          : isHtml
                            ? 'var(--status-orange-soft)'
                            : 'var(--status-green-soft)',
                        color: isMd
                          ? 'var(--accent)'
                          : isHtml
                            ? 'var(--status-orange)'
                            : 'var(--status-green)',
                      }}
                    >
                      {isHtml ? (
                        <FileCode2 size={18} strokeWidth={1.8} />
                      ) : (
                        <FileText size={18} strokeWidth={1.8} />
                      )}
                    </span>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div
                        style={{
                          fontSize: 'calc(14px * var(--fs))',
                          fontWeight: 600,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          color: 'var(--text-1)',
                        }}
                      >
                        {stripDocExtension(d.name)}
                      </div>
                      <div
                        className="ap-din"
                        style={{
                          fontSize: 'calc(11.5px * var(--fs))',
                          marginTop: 2,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          color: 'var(--text-3)',
                        }}
                      >
                        {d.relPath} · {isMd ? '可编辑' : '只读预览'}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )
        ) : (
          <>
            {/* 收藏置顶分区：收藏的 Markdown 文档置顶展示，点击直达阅读，行尾 `⋯` 可取消收藏 */}
            {pinnedEntries.length > 0 && (
              <div
                className="ap-card"
                style={{
                  padding: '4px 0 2px',
                  border: '0.5px solid var(--line)',
                  marginBottom: 10,
                  display: 'flex',
                  flexDirection: 'column',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 5,
                    padding: '2px 8px 4px 10px',
                    fontSize: 'calc(11px * var(--fs))',
                    fontWeight: 600,
                    color: 'var(--text-3)',
                  }}
                >
                  <Star size={12} strokeWidth={2.2} style={{ color: 'var(--status-orange)', flexShrink: 0 }} />
                  <span>收藏置顶</span>
                  <span className="ap-din" style={{ color: 'var(--text-4)', fontWeight: 500 }}>
                    {pinnedEntries.length}
                  </span>
                </div>
                {pinnedEntries.map((e) => (
                  <div
                    key={`pin:${e.relPath}`}
                    role="button"
                    tabIndex={0}
                    onClick={() => handleRowClick(() => openDoc(e.relPath))}
                    onKeyDown={(ev) => {
                      if (ev.key === 'Enter' || ev.key === ' ') {
                        ev.preventDefault();
                        handleRowClick(() => openDoc(e.relPath));
                      }
                    }}
                    style={{
                      width: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 5,
                      padding: '6px 2px 6px 10px',
                      color: 'var(--text-1)',
                      cursor: 'pointer',
                    }}
                  >
                    <span style={{ display: 'flex', flexShrink: 0, color: 'var(--accent)' }}>
                      <FileText size={16} strokeWidth={1.8} />
                    </span>
                    <span
                      style={{
                        flex: 1,
                        minWidth: 0,
                        fontSize: 'calc(13.5px * var(--fs))',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {stripDocExtension(e.name)}
                    </span>
                    <span
                      className="ap-din"
                      style={{
                        fontSize: 'calc(10.5px * var(--fs))',
                        color: 'var(--text-4)',
                        flexShrink: 0,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        maxWidth: 110,
                      }}
                    >
                      {getParentRelPath(e.relPath) || '根目录'}
                    </span>
                    <RowActionButton label={`操作 ${e.name}`} onActivate={() => openActions(e)} />
                  </div>
                ))}
              </div>
            )}
            <div
              className="ap-card"
              style={{
                padding: '2px 0',
                border: rootDropActive ? '1px dashed var(--accent)' : '0.5px solid var(--line)',
                background: rootDropActive ? 'var(--accent-soft)' : undefined,
                display: 'flex',
                flexDirection: 'column',
              }}
            >
              {visibleRows.map(({ node, depth }) => {
                const e = node.entry;
                const hasChildren = e.isDir && node.children.length > 0;
                const isOpen = !!expanded[e.relPath];
                const isMd = isMarkdownDocFile(e.name);
                const isPdf = isPdfDocPath(e.name);
                const isHtml = isHtmlDocPath(e.name);
                const isPinned = !e.isDir && pinnedDocs.includes(e.relPath);
                const indent = 10 + Math.min(depth, 6) * 13;
                const dragStyle = rowDragStyle(e.relPath);
                if (e.isDir) {
                return (
                  <div
                    key={e.relPath}
                    role="button"
                    tabIndex={0}
                    data-doc-row-path={e.relPath}
                    data-doc-row-dir="1"
                    aria-expanded={hasChildren ? isOpen : false}
                    onPointerDown={(ev) => handleRowPointerDown(ev, e)}
                    onClick={() =>
                      handleRowClick(() => {
                        if (hasChildren) toggleDir(e.relPath);
                      })
                    }
                    onKeyDown={(ev) => {
                      if (ev.key === 'Enter' || ev.key === ' ') {
                        ev.preventDefault();
                        handleRowClick(() => {
                          if (hasChildren) toggleDir(e.relPath);
                        });
                      }
                    }}
                    style={{
                      width: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 5,
                      padding: '6px 2px 6px ' + `${indent}px`,
                      border: 0,
                      background: 'transparent',
                      textAlign: 'left',
                      cursor: hasChildren ? 'pointer' : 'default',
                      color: 'var(--text-1)',
                      userSelect: 'none',
                      WebkitUserSelect: 'none',
                      WebkitTouchCallout: 'none',
                      ...dragStyle,
                    }}
                  >
                    <span
                      style={{
                        display: 'flex',
                        color: 'var(--text-3)',
                        flexShrink: 0,
                        transform: isOpen ? 'rotate(90deg)' : 'none',
                        transition: 'transform 0.15s ease',
                        opacity: hasChildren ? 1 : 0,
                      }}
                    >
                      <ChevronRight size={15} strokeWidth={2} />
                    </span>
                    <span
                      style={{
                        display: 'flex',
                        color: 'var(--accent)',
                        flexShrink: 0,
                        opacity: isOpen ? 1 : 0.85,
                      }}
                    >
                      {isOpen && hasChildren ? (
                        <FolderOpen size={17} strokeWidth={1.8} />
                      ) : (
                        <Folder size={17} strokeWidth={1.8} />
                      )}
                    </span>
                    <span
                      style={{
                        flex: 1,
                        minWidth: 0,
                        fontSize: 'calc(14px * var(--fs))',
                        fontWeight: 600,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {e.name}
                    </span>
                    <span
                      className="ap-din"
                      style={{
                        fontSize: 'calc(11.5px * var(--fs))',
                        color: 'var(--text-3)',
                        flexShrink: 0,
                      }}
                    >
                      {folderCounts.get(e.relPath) ?? node.children.length}
                    </span>
                    <RowActionButton
                      label={`操作目录 ${e.name}`}
                      onActivate={() => openActions(e)}
                    />
                  </div>
                );
              }
              return (
                <div
                  key={e.relPath}
                  role="button"
                  tabIndex={0}
                  data-doc-row-path={e.relPath}
                  data-doc-row-dir="0"
                  onPointerDown={(ev) => handleRowPointerDown(ev, e)}
                  onClick={() => handleRowClick(() => openDoc(e.relPath))}
                  onKeyDown={(ev) => {
                    if (ev.key === 'Enter' || ev.key === ' ') {
                      ev.preventDefault();
                      handleRowClick(() => openDoc(e.relPath));
                    }
                  }}
                  style={{
                    width: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 5,
                    padding: '6px 2px 6px ' + `${indent + 20}px`,
                    border: 0,
                    background: 'transparent',
                    textAlign: 'left',
                    cursor: 'pointer',
                    color: 'var(--text-1)',
                    userSelect: 'none',
                    WebkitUserSelect: 'none',
                    WebkitTouchCallout: 'none',
                    ...dragStyle,
                  }}
                >
                  <span
                    style={{
                      display: 'flex',
                      flexShrink: 0,
                      color: isMd ? 'var(--accent)' : isPdf ? 'var(--status-green)' : 'var(--status-orange)',
                    }}
                  >
                    {isHtml ? (
                      <FileCode2 size={16} strokeWidth={1.8} />
                    ) : (
                      <FileText size={16} strokeWidth={1.8} />
                    )}
                  </span>
                  <span
                    style={{
                      flex: 1,
                      minWidth: 0,
                      fontSize: 'calc(13.5px * var(--fs))',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {stripDocExtension(e.name)}
                  </span>
                  {isPinned && (
                    <Star
                      size={12}
                      strokeWidth={2.2}
                      style={{ color: 'var(--status-orange)', flexShrink: 0 }}
                      aria-hidden="true"
                    />
                  )}
                  {!isMd && (
                    <span
                      className="ap-din"
                      style={{
                        fontSize: 'calc(10.5px * var(--fs))',
                        color: isPdf ? 'var(--status-green)' : 'var(--status-orange)',
                        flexShrink: 0,
                      }}
                    >
                      {isPdf ? 'PDF' : 'HTML'}
                    </span>
                  )}
                  <RowActionButton
                    label={`操作文档 ${e.name}`}
                    onActivate={() => openActions(e)}
                  />
                </div>
              );
            })}
            </div>
          </>
        )}
      </div>

      {/* 拖拽插入指示线：贯穿整行的 accent 横线 + 两端圆点（对齐 PC 端插入线视觉） */}
      {insertLine && (
        <div
          aria-hidden="true"
          style={{
            position: 'fixed',
            left: insertLine.left + 2,
            width: Math.max(0, insertLine.width - 4),
            top: insertLine.y - 1.5,
            height: 3,
            zIndex: 89,
            pointerEvents: 'none',
            borderRadius: 999,
            background: 'var(--accent)',
            boxShadow: '0 0 0 1px var(--accent-soft), 0 0 10px 0 var(--accent)',
          }}
        >
          <span
            style={{
              position: 'absolute',
              left: -3,
              top: -3,
              width: 9,
              height: 9,
              borderRadius: '50%',
              background: 'var(--accent)',
              border: '1.5px solid var(--surface)',
              boxSizing: 'border-box',
            }}
          />
          <span
            style={{
              position: 'absolute',
              right: -3,
              top: -3,
              width: 9,
              height: 9,
              borderRadius: '50%',
              background: 'var(--accent)',
              border: '1.5px solid var(--surface)',
              boxSizing: 'border-box',
            }}
          />
        </div>
      )}

      {/* 拖拽幽灵：横向固定在原行位置（与行同宽），只随手指上下移动，保证视觉上「抓住的是这一行」 */}
      {drag && (
        <div
          style={{
            position: 'fixed',
            left: drag.left,
            width: drag.width,
            top: clampGhostTop(drag.y - drag.grabOffsetY),
            zIndex: 90,
            pointerEvents: 'none',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: `9px 10px 9px ${drag.padLeft}px`,
            boxSizing: 'border-box',
            borderRadius: 10,
            background: 'var(--surface)',
            border: '1.5px solid var(--accent)',
            boxShadow: '0 10px 26px rgba(0,0,0,0.32)',
            color: 'var(--text-1)',
            fontSize: 'calc(14px * var(--fs))',
            fontWeight: 600,
            overflow: 'hidden',
            whiteSpace: 'nowrap',
          }}
        >
          {drag.srcIsDir ? (
            <Folder size={18} strokeWidth={1.9} style={{ color: 'var(--accent)', flexShrink: 0 }} />
          ) : (
            <FileText size={17} strokeWidth={1.9} style={{ color: 'var(--accent)', flexShrink: 0 }} />
          )}
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', flex: 1, minWidth: 0 }}>
            {drag.srcName}
          </span>
          <GripVertical size={15} strokeWidth={2} style={{ color: 'var(--text-3)', flexShrink: 0, opacity: 0.8 }} />
        </div>
      )}

      {/* 移动进行中的轻提示 */}
      {moving && (
        <div
          style={{
            position: 'fixed',
            left: 0,
            right: 0,
            bottom: 'calc(96px + env(safe-area-inset-bottom, 0px))',
            display: 'flex',
            justifyContent: 'center',
            pointerEvents: 'none',
            zIndex: 80,
          }}
        >
          <span
            style={{
              padding: '6px 14px',
              borderRadius: 999,
              background: 'var(--surface)',
              border: '0.5px solid var(--line)',
              color: 'var(--text-2)',
              fontSize: 'calc(12px * var(--fs))',
              boxShadow: '0 4px 12px rgba(0,0,0,0.16)',
            }}
          >
            正在移动…
          </span>
        </div>
      )}

      {/* 新建选择面板：新建文档 / 新建目录（默认建在根目录） */}
      <BottomSheet open={creatorOpen} onClose={() => setCreatorOpen(false)} compact autoHeight label="新建">
        <SheetHeader title="新建" onCancel={() => setCreatorOpen(false)} cancelText="取消" />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '12px 14px 20px' }}>
          <ActionRow
            icon={<FileText size={18} strokeWidth={1.9} />}
            color="var(--accent)"
            bg="var(--accent-soft)"
            title="新建文档"
            desc="在根目录创建 Markdown 文档"
            onSelect={() => openPrompt({ kind: 'newDoc', parentDir: '' })}
          />
          <ActionRow
            icon={<FolderPlus size={18} strokeWidth={1.9} />}
            color="var(--accent)"
            bg="var(--accent-soft)"
            title="新建目录"
            desc="在根目录创建文件夹（空目录以占位文件保留）"
            onSelect={() => openPrompt({ kind: 'newDir', parentDir: '' })}
          />
        </div>
      </BottomSheet>

      {/* 行尾 `⋯` 操作面板 */}
      <BottomSheet
        open={!!actionEntry}
        onClose={() => setActionEntry(null)}
        compact
        autoHeight
        label="文档操作"
      >
        <SheetHeader
          title={
            actionEntry
              ? actionEntry.isDir
                ? `目录 · ${actionEntry.name}`
                : `文档 · ${stripDocExtension(actionEntry.name)}`
              : ''
          }
          onCancel={() => setActionEntry(null)}
          cancelText="取消"
        />
        {actionEntry && (
          <div
            className="m-scroll"
            style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '12px 14px 20px', overflowY: 'auto' }}
          >
            {!actionEntry.isDir && (
              <ActionRow
                icon={
                  <Star
                    size={18}
                    strokeWidth={1.9}
                    fill={pinnedDocs.includes(actionEntry.relPath) ? 'var(--status-orange)' : 'none'}
                    color="var(--status-orange)"
                  />
                }
                color="var(--status-orange)"
                bg="var(--status-orange-soft)"
                title={pinnedDocs.includes(actionEntry.relPath) ? '取消收藏' : '收藏置顶'}
                desc={pinnedDocs.includes(actionEntry.relPath) ? '从收藏置顶分区移除' : '在知识库顶部单独展示，快速打开'}
                onSelect={() => void requestTogglePin(actionEntry)}
              />
            )}
            <ActionRow
              icon={<Pencil size={18} strokeWidth={1.9} />}
              color="var(--accent)"
              bg="var(--accent-soft)"
              title="重命名"
              desc="同目录内改名，自动更新指向它的文档链接"
              onSelect={() => openPrompt({ kind: 'rename', entry: actionEntry })}
            />
            {!actionEntry.isDir && isMarkdownDocFile(actionEntry.relPath) && (
              <ActionRow
                icon={<Copy size={18} strokeWidth={1.9} />}
                color="var(--accent)"
                bg="var(--accent-soft)"
                title="创建副本"
                desc="在同目录生成「副本」文档（仅 Markdown）"
                onSelect={() => void requestDuplicate(actionEntry)}
              />
            )}
            {!actionEntry.isDir && (
              <ActionRow
                icon={<Link2 size={18} strokeWidth={1.9} />}
                color="var(--accent)"
                bg="var(--accent-soft)"
                title="复制引用链接"
                desc="复制 Markdown 相对引用链接，可粘贴到其它文档"
                onSelect={() => void requestCopyRefLink(actionEntry)}
              />
            )}
            {actionEntry.isDir && (
              <>
                <ActionRow
                  icon={<FileText size={18} strokeWidth={1.9} />}
                  color="var(--accent)"
                  bg="var(--accent-soft)"
                  title="在此新建文档"
                  desc={`新建到「${actionEntry.name}」目录`}
                  onSelect={() => openPrompt({ kind: 'newDoc', parentDir: actionEntry.relPath })}
                />
                <ActionRow
                  icon={<FolderPlus size={18} strokeWidth={1.9} />}
                  color="var(--accent)"
                  bg="var(--accent-soft)"
                  title="在此新建目录"
                  desc={`在「${actionEntry.name}」下创建子目录`}
                  onSelect={() => openPrompt({ kind: 'newDir', parentDir: actionEntry.relPath })}
                />
              </>
            )}
            <ActionRow
              icon={<Trash2 size={18} strokeWidth={1.9} />}
              color="var(--status-red)"
              bg="var(--status-red-soft)"
              title={actionEntry.isDir ? '删除目录' : '删除文档'}
              desc="远端仓库同步删除，不可恢复"
              onSelect={() => {
                const entry = actionEntry;
                setActionEntry(null);
                requestDelete(entry);
              }}
            />
          </div>
        )}
      </BottomSheet>

      {/* 新建 / 重命名输入弹窗（覆盖在页面之上，与 ConfirmDialog 同风格） */}
      {prompt && (
        <div
          className="ap-fade-in"
          onClick={() => {
            if (!promptBusy) setPrompt(null);
          }}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 76,
            display: 'grid',
            placeItems: 'center',
            padding: '0 24px',
            background: 'var(--backdrop-mask)',
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="输入名称"
            onClick={(e) => e.stopPropagation()}
            className="ap-lg ap-lg-thick"
            style={{
              width: '100%',
              maxWidth: 330,
              borderRadius: 18,
              padding: '18px 18px 14px',
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            <div style={{ fontSize: 'calc(15.5px * var(--fs))', fontWeight: 700, color: 'var(--text-1)' }}>
              {prompt.kind === 'newDoc'
                ? '新建文档'
                : prompt.kind === 'newDir'
                  ? '新建目录'
                  : prompt.entry.isDir
                    ? '重命名目录'
                    : '重命名文档'}
            </div>
            <div style={{ fontSize: 'calc(12px * var(--fs))', color: 'var(--text-3)', lineHeight: 1.5 }}>
              {prompt.kind === 'newDoc'
                ? `位置：${prompt.parentDir || '根目录'} · 自动补 .md 后缀`
                : prompt.kind === 'newDir'
                  ? `位置：${prompt.parentDir || '根目录'}`
                  : `位置：${getParentRelPath(prompt.entry.relPath) || '根目录'}${prompt.entry.isDir ? '' : ' · 保留原文件后缀'}`}
            </div>
            <input
              className="ap-input"
              autoFocus
              value={promptValue}
              onChange={(e) => setPromptValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void submitPrompt();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  if (!promptBusy) setPrompt(null);
                }
              }}
              placeholder={
                prompt.kind === 'newDoc'
                  ? '文档名称'
                  : prompt.kind === 'newDir'
                    ? '目录名称'
                    : prompt.entry.isDir
                      ? '新目录名称'
                      : '新文档名称（无需后缀）'
              }
              style={{ padding: '10px 12px', fontSize: 'calc(14px * var(--fs))' }}
            />
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 4 }}>
              <button
                type="button"
                className="ap-btn"
                disabled={promptBusy}
                onClick={() => setPrompt(null)}
                style={{
                  border: 0,
                  padding: '10px 0',
                  borderRadius: 10,
                  fontSize: 'calc(13.5px * var(--fs))',
                  fontWeight: 600,
                  background: 'var(--bg-subtle)',
                  color: 'var(--text-1)',
                  cursor: promptBusy ? 'default' : 'pointer',
                }}
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => void submitPrompt()}
                disabled={promptBusy || !promptValue.trim()}
                className="ap-btn-primary"
                style={{
                  border: 0,
                  padding: '10px 0',
                  borderRadius: 10,
                  fontSize: 'calc(13.5px * var(--fs))',
                  fontWeight: 600,
                  cursor: promptBusy || !promptValue.trim() ? 'default' : 'pointer',
                  opacity: promptBusy || !promptValue.trim() ? 0.55 : 1,
                }}
              >
                {promptBusy
                  ? prompt.kind === 'rename'
                    ? '重命名中…'
                    : '创建中…'
                  : prompt.kind === 'rename'
                    ? '重命名'
                    : '创建'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 删除确认弹窗 */}
      <ConfirmDialog
        open={!!deleteTarget}
        title={deleteTarget ? (deleteTarget.isDir ? '删除目录' : '删除文档') : ''}
        message={
          deleteTarget
            ? deleteTarget.isDir
              ? `将删除目录「${deleteTarget.name}」及其中的 ${deleteTarget.fileCount} 篇文档（远端仓库同步删除，不可恢复）。`
              : `将删除文档「${deleteTarget.name}」（远端仓库同步删除，不可恢复）。`
            : ''
        }
        confirmText={deleting ? '删除中…' : '删除'}
        cancelText="取消"
        danger
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />

      {/* 文档阅读 / 编辑抽屉 */}
      <DocReaderDrawer relPath={readingRelPath} onClose={() => setReadingRelPath(null)} />
    </div>
  );
}

/** 操作面板中的单行选项：图标 + 标题 + 说明 */
function ActionRow(props: {
  icon: React.ReactNode;
  color: string;
  bg: string;
  title: string;
  desc?: string;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={props.onSelect}
      style={{
        width: '100%',
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        padding: '10px 12px',
        borderRadius: 12,
        border: '0.5px solid var(--line)',
        background: 'var(--surface)',
        textAlign: 'left',
        cursor: 'pointer',
      }}
    >
      <span
        style={{
          width: 36,
          height: 36,
          borderRadius: 10,
          display: 'grid',
          placeItems: 'center',
          flexShrink: 0,
          background: props.bg,
          color: props.color,
        }}
      >
        {props.icon}
      </span>
      <span style={{ minWidth: 0, flex: 1, display: 'flex', flexDirection: 'column', gap: 2 }}>
        <span style={{ fontSize: 'calc(14px * var(--fs))', fontWeight: 600, color: 'var(--text-1)' }}>
          {props.title}
        </span>
        {props.desc && (
          <span
            style={{
              fontSize: 'calc(11.5px * var(--fs))',
              color: 'var(--text-3)',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {props.desc}
          </span>
        )}
      </span>
    </button>
  );
}

/**
 * 行尾操作按钮（删除）：
 * 用 `onPointerDown` 阻止冒泡，避免触发行的长按拖拽与点击（打开文档/展开目录）。
 */
function RowActionButton(props: { label: string; onActivate: () => void }) {
  return (
    <button
      type="button"
      aria-label={props.label}
      title={props.label}
      onPointerDown={(ev) => ev.stopPropagation()}
      onClick={(ev) => {
        ev.stopPropagation();
        props.onActivate();
      }}
      style={{
        width: 32,
        height: 32,
        flexShrink: 0,
        display: 'grid',
        placeItems: 'center',
        border: 0,
        background: 'transparent',
        color: 'var(--text-3)',
        borderRadius: 8,
        cursor: 'pointer',
        padding: 0,
      }}
    >
      <MoreVertical size={18} strokeWidth={2.1} />
    </button>
  );
}
