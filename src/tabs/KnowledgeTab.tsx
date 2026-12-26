import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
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
  FolderInput,
  FolderOpen,
  FolderPlus,
  GripVertical,
  Link2,
  Loader2,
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
  joinDocRelPath,
  reorderDocSiblings,
  stripDocExtension,
  type DocEntry,
  type DocOrderMap,
  type DocTreeNode,
} from '@/domain/docs';
import { SYNC_PROVIDER_LABEL } from '@/app-types';
import { isMarkdownDocPath } from '@/domain/docSync';
import { dropZoneKey, resolveDropZone, type DropZone } from '@/domain/docDrag';
import { DocReaderDrawer } from '@/components/DocReaderDrawer';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { KnowledgePlanetSheet, PlanetOrbitIcon } from '@/components/KnowledgePlanetSheet';
import { MoveToSheet } from '@/components/MoveToSheet';
import { BottomSheet, SheetHeader } from '@/components/sheet';

/** 长按进入拖拽的等待时长（触屏按住超过该时长才进入拖拽，避免与页面滚动冲突） */
const LONG_PRESS_MS = 300;
/** 触屏在进入拖拽前的移动容差（超过即视为滚动，取消长按）：放宽到 16px 避免手指轻微抖动被误判 */
const TOUCH_CANCEL_PX = 16;
/** 鼠标进入拖拽的移动阈值 */
const MOUSE_DRAG_PX = 5;
/** 拖拽悬停在折叠目录上多少毫秒后自动展开 */
const AUTO_EXPAND_MS = 550;
/** 拖拽时自动滚动的边缘感应高度 */
const AUTOSCROLL_EDGE_PX = 84;
/** 自动滚动的最小速度（px/帧） */
const AUTOSCROLL_MIN_PX = 4;
/** 自动滚动的最大速度（px/帧）：手指越靠近边缘越快，解决跨屏拖拽到远处目录的问题 */
const AUTOSCROLL_MAX_PX = 28;
/**
 * 拖拽幽灵宽度占原行宽度的比例：幽灵压得比原行窄（靠右贴齐原行），
 * 让插入线左半段与左端圆点在幽灵外侧完整露出，手指挡住中间时也能看清落点。
 */
const GHOST_WIDTH_RATIO = 0.7;
/** 拖拽幽灵高度（px）：比原行（约 44px）矮一截，只保留图标 + 短标题的紧凑块 */
const GHOST_HEIGHT_PX = 32;
/** 幽灵左内边距上限（px）：窄幽灵里不再沿用整行缩进，避免图标被挤到右侧 */
const GHOST_PAD_LEFT_MAX = 16;

/**
 * 拖拽落点意图（与 `docDrag.resolveDropZone` 保持一致）：
 * 移入目录内部，或插入到兄弟节点前/后。
 */
type DropIntent = DropZone;

/** 拖拽插入线的视口几何信息：横线中心纵坐标 + 左右范围，由行元素 getBoundingClientRect 实时计算 */
interface InsertLineGeometry {
  y: number;
  left: number;
  width: number;
}

/** 拖起状态（用于渲染跟随手指的幽灵与高亮）：不含实时坐标，坐标由 ref + rAF 直接驱动 DOM，避免每帧整页重渲染 */
interface DragState {
  srcRelPath: string;
  srcName: string;
  srcIsDir: boolean;
  /** 幽灵元素固定的横向位置（px，视口坐标）：靠右贴齐原行右边缘，左侧留出插入线可见区 */
  left: number;
  /** 幽灵宽度（px）：原行宽度的 GHOST_WIDTH_RATIO，避免压住整条插入线 */
  width: number;
  /** 幽灵左内边距（px）：沿用原行缩进但设上限，窄幽灵里不出现大段留白 */
  padLeft: number;
  /** 手指/指针相对幽灵顶部的抓取偏移（px）：拖动时保持恒定，仅随上下移动 */
  grabOffsetY: number;
  /** 拖起瞬间的指针纵坐标：幽灵以该位置为基准做 translate 位移 */
  startY: number;
}

/**
 * 计算「撤销移动」时回到原目录的插入定位：
 * 从移动前的 docOrder 快照里找被移动项后面的同类型兄弟作为 `before` 目标，没有则找前一个兄弟作为 `after` 目标。
 */
function computeMoveBackHint(
  prevOrder: DocOrderMap,
  entries: DocEntry[],
  originalParent: string,
  srcRelPath: string,
  isDir: boolean,
): { targetRelPath: string; position: 'before' | 'after' } | undefined {
  const srcName = getBaseName(srcRelPath);
  const siblings = entries.filter(
    (e) =>
      e.relPath !== srcRelPath &&
      e.isDir === isDir &&
      getParentRelPath(e.relPath) === originalParent,
  );
  const byName = new Map(siblings.map((e) => [e.name, e]));
  const ordered = (prevOrder[originalParent] ?? []).filter((n) => byName.has(n));
  const srcIdx = ordered.indexOf(srcName);
  if (srcIdx >= 0) {
    const next = ordered[srcIdx + 1];
    if (next) return { targetRelPath: joinDocRelPath(originalParent, next), position: 'before' };
    const prev = ordered[srcIdx - 1];
    if (prev) return { targetRelPath: joinDocRelPath(originalParent, prev), position: 'after' };
    return undefined;
  }
  // 快照里没有该名字（例如从未手动排序过）：取同目录兄弟中自然排序的后一个作为 before 目标
  const sortedNames = siblings
    .map((e) => e.name)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
  const lower = srcName.toLowerCase();
  const after = sortedNames.find((n) => n.localeCompare(lower, undefined, { sensitivity: 'base' }) > 0);
  if (after) return { targetRelPath: joinDocRelPath(originalParent, after), position: 'before' };
  const before = [...sortedNames].reverse().find(
    (n) => n.localeCompare(lower, undefined, { sensitivity: 'base' }) < 0,
  );
  if (before) return { targetRelPath: joinDocRelPath(originalParent, before), position: 'after' };
  return undefined;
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
  /** 空态「去配置同步」按钮：由 App 打开 Gitee 同步设置抽屉 */
  onRequestSync?: () => void;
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
  /** 知识星球关系图谱全屏抽屉 */
  const [planetOpen, setPlanetOpen] = useState(false);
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
  /** 拖拽插入线的视口几何（与 dropIntent 同步更新，单独存状态便于渲染 fixed 横线） */
  const [insertLineGeom, setInsertLineGeom] = useState<InsertLineGeometry | null>(null);
  const [moving, setMoving] = useState(false);
  /** 「移动到…」目标目录选择面板：打开时暂存被移动条目，关闭时清空 */
  const [moveTargetEntry, setMoveTargetEntry] = useState<DocEntry | null>(null);

  const listRef = useRef<HTMLDivElement | null>(null);
  /** 拖拽幽灵 DOM 引用：坐标由 rAF 直接写 transform，绕开 React 重渲染 */
  const ghostRef = useRef<HTMLDivElement | null>(null);
  /** 上一次写入的落点键：只有落点变化时才 setState，避免指针每帧移动都触发整页重渲染 */
  const lastDropKeyRef = useRef('');
  /** 上一次写入的插入线几何：用于比较是否发生位移，避免滚动时每帧重复 setState */
  const lastLineRef = useRef<InsertLineGeometry | null>(null);
  /** 拖拽中指针位置（ref，供 rAF 自动滚动与落点刷新读取） */
  const pointerPosRef = useRef({ x: 0, y: 0 });
  /** 最近一次（react 回调）计算出的落点意图及其几何，松手时从此读取，避免闭包滞后 */
  const lastIntentRef = useRef<{ intent: DropIntent | null; line: InsertLineGeometry | null }>({
    intent: null,
    line: null,
  });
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
  /** 当前数据源展示名（未配置时也按已选数据源显示，避免界面写死 Gitee） */
  const providerLabel = SYNC_PROVIDER_LABEL[syncConfig.provider] ?? SYNC_PROVIDER_LABEL.gitee;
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

  /**
   * 跨目录移动（文件或整个目录），完成后展开目标目录并同步当前阅读路径；
   * 成功后 Toast 附带「撤销」按钮（约 6 秒窗口），点击即把条目移回原目录并尽量还原同层顺序。
   */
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
      const srcParent = getParentRelPath(srcRelPath);
      // 移动前快照：撤销时用来定位回原目录的同层插入位置
      const prevOrderSnapshot = docOrderRef.current;
      const prevEntriesSnapshot = docsTreeRef.current;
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
        // 撤销所需信息：移回原目录 + 原同层插入位置
        const undoHint = computeMoveBackHint(
          prevOrderSnapshot,
          prevEntriesSnapshot,
          srcParent,
          srcRelPath,
          srcIsDir,
        );
        const undoMove = () => {
          void (async () => {
            if (movingRef.current) return;
            setMoving(true);
            try {
              showToast(`正在撤销：移回「${srcParent || '根目录'}」…`);
              const undoRes = await moveDocEntry(res.newRelPath, srcParent, undoHint);
              if (!undoRes.ok) {
                showToast(`撤销失败：${undoRes.error ?? '未知错误'}`, 'err');
                return;
              }
              expandAncestors(srcParent);
              setReadingRelPath((prev) => {
                if (!prev) return prev;
                if (prev === res.newRelPath) return undoRes.newRelPath;
                if (srcIsDir && prev.startsWith(`${res.newRelPath}/`)) {
                  return `${undoRes.newRelPath}/${prev.slice(res.newRelPath.length + 1)}`;
                }
                return prev;
              });
              showToast('已撤销移动');
            } finally {
              setMoving(false);
            }
          })();
        };
        const toastAction = { label: '撤销', onClick: undoMove };
        if (res.cleanupFailed > 0) {
          showToast(
            `已移动，但有 ${res.cleanupFailed} 个旧路径暂未清理，将在下次同步自动补删`,
            'err',
            toastAction,
          );
        } else if (res.rewrittenCount > 0) {
          showToast(
            `已移动到「${targetDir || '根目录'}」，并更新 ${res.rewrittenCount} 篇文档链接`,
            'ok',
            toastAction,
          );
        } else {
          showToast('已移动到目标目录', 'ok', toastAction);
        }
      } finally {
        setMoving(false);
      }
    },
    [expandAncestors, moveDocEntry, showToast],
  );

  /** 计算拖拽落点：目标行意图来自纯函数 `resolveDropZone`，并返回插入线几何；空白区域回落为移入根目录 */
  const computeDropTarget = useCallback(
    (clientX: number, clientY: number, entry: DocEntry): { intent: DropIntent | null; line: InsertLineGeometry | null } => {
      const container = listRef.current;
      if (!container) return { intent: null, line: null };
      const el = document.elementFromPoint(clientX, clientY) as HTMLElement | null;
      if (!el) return { intent: null, line: null };
      const rowEl = el.closest('[data-doc-row-path]') as HTMLElement | null;
      const srcParent = getParentRelPath(entry.relPath);

      if (rowEl && container.contains(rowEl)) {
        const targetRelPath = rowEl.dataset.docRowPath || '';
        const targetIsDir = rowEl.dataset.docRowDir === '1';
        const rect = rowEl.getBoundingClientRect();
        const ratio = (clientY - rect.top) / Math.max(1, rect.height);
        const intent = resolveDropZone({
          srcRelPath: entry.relPath,
          srcIsDir: entry.isDir,
          targetRelPath,
          targetIsDir,
          ratio,
        });
        if (!intent) return { intent: null, line: null };
        if (intent.kind === 'inside') return { intent, line: null };
        return {
          intent,
          line: {
            y: intent.kind === 'before' ? rect.top : rect.bottom,
            left: rect.left,
            width: rect.width,
          },
        };
      }

      // 落在列表空白区域：非根目录节点可拖到空白处移回根目录
      if (container.contains(el) && srcParent !== '') {
        return { intent: { kind: 'inside', dirRelPath: '' }, line: null };
      }
      return { intent: null, line: null };
    },
    [],
  );

  /**
   * 行的指针按下处理：
   * - 触屏：长按 300ms 进入拖拽（期间手指移动超过 16px 视为滚动，取消长按）；
   * - 鼠标：按下后移动超过 5px 即进入拖拽；
   * - 拖拽期间指针坐标只写入 ref，由 rAF 统一驱动幽灵位移、自动滚动与落点刷新，
   *   落点未变化时不触发 React setState，避免每帧整页重渲染。
   */
  const handleRowPointerDown = useCallback(
    (e: React.PointerEvent<HTMLElement>, entry: DocEntry) => {
      if (movingRef.current || searching) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (drag) return;

      const startX = e.clientX;
      const startY = e.clientY;
      const isMouse = e.pointerType === 'mouse';
      // 记录被按下的行元素：拖起时据此确定幽灵的横向位置与宽度，窄幽灵靠右贴齐原行、左侧露出插入线
      const rowEl = e.currentTarget as HTMLElement;
      let activated = false;
      /** 幽灵位移基准：进入拖拽瞬间的指针纵坐标，后续位移 = 当前 y - 基准 y */
      let dragBaseY = startY;
      let longPressTimer: ReturnType<typeof setTimeout> | null = null;
      let autoExpandTimer: ReturnType<typeof setTimeout> | null = null;
      let autoExpandTarget: string | null = null;
      let rafId: number | null = null;

      pointerPosRef.current = { x: startX, y: startY };
      lastDropKeyRef.current = '';
      lastLineRef.current = null;
      lastIntentRef.current = { intent: null, line: null };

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

      /** 刷新幽灵位移（直接改 DOM transform）与落点状态（仅落点键变化时才 setState） */
      const refreshDragVisual = () => {
        const ghost = ghostRef.current;
        if (ghost) {
          // 幽灵纵向严格跟随手指（不再钳制在视口内），保持与手指的抓取偏移恒定
          ghost.style.transform = `translate3d(0, ${pointerPosRef.current.y - dragBaseY}px, 0)`;
        }
        const { intent, line } = computeDropTarget(
          pointerPosRef.current.x,
          pointerPosRef.current.y,
          entry,
        );
        lastIntentRef.current = { intent, line };
        const key = dropZoneKey(intent);
        if (key !== lastDropKeyRef.current) {
          lastDropKeyRef.current = key;
          lastLineRef.current = line;
          setDropIntent(intent);
          setInsertLineGeom(line);
        } else if (line && lastLineRef.current) {
          // 落点未变但行位置可能因自动滚动/自动展开而移动：仅位移超过 0.5px 才刷新，避免每帧 setState
          if (
            Math.abs(line.y - lastLineRef.current.y) > 0.5 ||
            Math.abs(line.left - lastLineRef.current.left) > 0.5 ||
            Math.abs(line.width - lastLineRef.current.width) > 0.5
          ) {
            lastLineRef.current = line;
            setInsertLineGeom(line);
          }
        } else if (!line) {
          lastLineRef.current = null;
        }
        if (intent && intent.kind === 'inside' && intent.dirRelPath) {
          scheduleAutoExpand(intent.dirRelPath);
        } else {
          clearAutoExpand();
        }
      };

      /** 每帧循环：处理边缘自动滚动并刷新幽灵与落点 */
      const frameTick = () => {
        if (!activated) return;
        const container = listRef.current;
        if (container) {
          const rect = container.getBoundingClientRect();
          const y = pointerPosRef.current.y;
          const edge = AUTOSCROLL_EDGE_PX;
          let delta = 0;
          if (y < rect.top + edge) {
            const t = Math.min(1, (rect.top + edge - y) / edge);
            delta = -Math.round(AUTOSCROLL_MIN_PX + (AUTOSCROLL_MAX_PX - AUTOSCROLL_MIN_PX) * t);
          } else if (y > rect.bottom - edge) {
            const t = Math.min(1, (y - (rect.bottom - edge)) / edge);
            delta = Math.round(AUTOSCROLL_MIN_PX + (AUTOSCROLL_MAX_PX - AUTOSCROLL_MIN_PX) * t);
          }
          if (delta !== 0) container.scrollTop += delta;
        }
        refreshDragVisual();
        rafId = requestAnimationFrame(frameTick);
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
        // 幽灵宽度取原行宽度的 GHOST_WIDTH_RATIO（上限仍受视口约束）：左侧留出插入线可见区
        const ghostWidth = Math.min(rect.width * GHOST_WIDTH_RATIO, vw - 16);
        // 幽灵靠右贴齐原行右边缘：插入线左半段与左端圆点完整露在幽灵外侧
        const ghostLeft = Math.max(8, Math.min(rect.right - ghostWidth, vw - ghostWidth - 8));
        // 左内边距沿用原行缩进但设上限：窄幽灵里不出现大段留白，图标靠左看得见
        const rowPadLeft = parseFloat(getComputedStyle(rowEl).paddingLeft) || 12;
        const ghostPadLeft = Math.min(rowPadLeft, GHOST_PAD_LEFT_MAX);
        // 抓取点在「原行内」的相对高度按幽灵高度等比换算，保证幽灵切换时指针落在同一切口
        const grabOffsetY = rect.height > 0
          ? Math.max(0, Math.min(((y - rect.top) / rect.height) * GHOST_HEIGHT_PX, GHOST_HEIGHT_PX))
          : GHOST_HEIGHT_PX / 2;
        // 以实际激活拖拽时的指针位置为位移基准（鼠标是移动若干像素后触发，触屏是长按触发）
        dragBaseY = y;
        pointerPosRef.current = { x: pointerPosRef.current.x, y };
        setDrag({
          srcRelPath: entry.relPath,
          srcName: entry.isDir ? entry.name : stripDocExtension(entry.name),
          srcIsDir: entry.isDir,
          left: ghostLeft,
          width: ghostWidth,
          padLeft: ghostPadLeft,
          grabOffsetY,
          startY: y,
        });
        // 立即算一次落点并把幽灵放到手指抓取位置，避免首帧跳动
        refreshDragVisual();
        rafId = requestAnimationFrame(frameTick);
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
        lastDropKeyRef.current = '';
        lastLineRef.current = null;
        lastIntentRef.current = { intent: null, line: null };
        setDrag(null);
        setDropIntent(null);
        setInsertLineGeom(null);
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
            // 触屏：等待长按期间手指移动超过容差即视为滚动，取消本次拖拽
            if (dist > TOUCH_CANCEL_PX) cleanup();
            return;
          }
        }
        pointerPosRef.current = { x: ev.clientX, y: ev.clientY };
      };

      const onPointerCancel = () => {
        cancelDrag();
      };

      const onPointerUp = () => {
        const wasActive = activated;
        // 松手前按最终指针坐标再算一次落点，避免 rAF 尚未执行导致使用旧意图
        if (wasActive) {
          const { intent, line } = computeDropTarget(
            pointerPosRef.current.x,
            pointerPosRef.current.y,
            entry,
          );
          lastIntentRef.current = { intent, line };
        }
        const finalIntent = lastIntentRef.current.intent;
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
    [applyMove, applyReorder, computeDropTarget, drag, searching],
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

  /** 收藏置顶分区：展示仍存在于目录索引中的文档与目录（按收藏顺序） */
  const pinnedEntries = useMemo(() => {
    if (pinnedDocs.length === 0) return [];
    const byRel = new Map(docsTree.map((f) => [f.relPath, f]));
    return pinnedDocs
      .map((p) => byRel.get(p))
      .filter((e): e is DocEntry => !!e);
  }, [pinnedDocs, docsTree]);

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
      showToast(wasPinned ? '已取消收藏' : entry.isDir ? '已收藏并置顶该目录' : '已收藏并置顶');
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
    drag && dropIntent && dropIntent.kind !== 'inside' && insertLineGeom ? insertLineGeom : null;

  /** 空白区域（根目录）作为落点的提示高亮 */
  const rootDropActive = !!drag && !!dropIntent && dropIntent.kind === 'inside' && dropIntent.dirRelPath === '';

  /**
   * 递归渲染目录树节点：
   * 目录行后紧跟折叠容器（.ap-dir-collapse），通过 CSS Grid 的 grid-template-rows 在 0fr/1fr 间过渡实现展开/收起动画。
   * 子节点始终保留在 DOM 中（收起时高度 0、不参与命中），因此拖拽落点计算与按路径查找行都不受影响；
   * 收起时给容器加 aria-hidden，避免辅助技术读到不可见内容。
   * @param nodes 当前层级的节点数组
   * @param depth 层级深度（根为 0），用于缩进与子节点递归
   */
  const renderNodes = (nodes: DocTreeNode[], depth: number): ReactNode =>
    nodes.map((node) => {
      const e = node.entry;
      const hasChildren = e.isDir && node.children.length > 0;
      const isOpen = !!expanded[e.relPath];
      const isMd = isMarkdownDocFile(e.name);
      const isPdf = isPdfDocPath(e.name);
      const isHtml = isHtmlDocPath(e.name);
      const isPinned = !e.isDir && pinnedDocs.includes(e.relPath);
      const indent = 10 + Math.min(depth, 6) * 13;
      const dragStyle = rowDragStyle(e.relPath);

      // 目录行：渲染后追加折叠容器，包裹其全部子节点（保持组件树引用稳定，展开/收起时子节点不被卸载）
      if (e.isDir) {
        return (
          <Fragment key={e.relPath}>
            <div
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
                padding: '9px 2px 9px ' + `${indent}px`,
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
                  // 与高度过渡同一时长/缓动，让箭头旋转和子节点展开同时结束
                  transition: 'transform 240ms var(--ease)',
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
              {pinnedDocs.includes(e.relPath) && (
                <Star
                  size={12}
                  strokeWidth={2.2}
                  style={{ color: 'var(--status-orange)', flexShrink: 0 }}
                  aria-hidden="true"
                />
              )}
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
            {hasChildren && (
              <div
                className={`ap-dir-collapse${isOpen ? ' ap-dir-open' : ''}`}
                aria-hidden={!isOpen}
              >
                <div className="ap-dir-collapse-inner">{renderNodes(node.children, depth + 1)}</div>
              </div>
            )}
          </Fragment>
        );
      }

      // 文件行：点击打开只读/可编辑阅读抽屉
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
            padding: '9px 2px 9px ' + `${indent + 20}px`,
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
    });

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', position: 'relative' }}>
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
            onClick={() => setPlanetOpen(true)}
            aria-label="打开知识星球关系图谱"
            className="ap-tap"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              flexShrink: 0,
              padding: '9px 10px',
              borderRadius: 10,
              border: '0.5px solid var(--line)',
              background: 'var(--surface)',
              color: 'var(--text-1)',
              fontSize: 'calc(12.5px * var(--fs))',
              fontWeight: 600,
              cursor: 'pointer',
              whiteSpace: 'nowrap',
            }}
          >
            <PlanetOrbitIcon size={15} />
            星球
          </button>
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
              ? `尚未配置同步：知识库目录需从 ${providerLabel} 仓库同步获取`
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
            <span>长按拖拽可调整顺序或移动；也可点行尾 ⋯ 使用「移动到…」</span>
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
            {configured ? (
              <>
                <div>已配置同步但暂无目录索引</div>
                <div style={{ fontSize: 'calc(12.5px * var(--fs))', color: 'var(--text-4)' }}>
                  点击右上角刷新图标执行一次同步，即可看到仓库 docs/ 下的文档目录
                </div>
              </>
            ) : (
              <>
                <div>还没有配置 {providerLabel} 同步</div>
                <div
                  style={{
                    fontSize: 'calc(12.5px * var(--fs))',
                    color: 'var(--text-4)',
                    marginTop: 2,
                  }}
                >
                  配好后即可浏览仓库 docs/ 下的 Markdown / PDF 文档
                </div>
                <button
                  type="button"
                  onClick={() => props.onRequestSync?.()}
                  className="ap-tap"
                  style={{
                    marginTop: 14,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '9px 18px',
                    borderRadius: 999,
                    border: 0,
                    background: 'var(--accent)',
                    color: 'var(--accent-ink)',
                    fontSize: 'calc(13px * var(--fs))',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  去配置同步
                </button>
              </>
            )}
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
              未找到匹配的文档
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
                    onClick={() =>
                      handleRowClick(() => {
                        if (e.isDir) {
                          // 目录：展开祖先目录并滚动定位到目标行（展开动画 240ms，延后到动画结束再定位，
                          // 否则目标行在高度过渡期间位置还在变化，滚动会停在旧坐标）
                          expandAncestors(e.relPath);
                          setExpanded((prev) => ({ ...prev, [e.relPath]: true }));
                          window.setTimeout(() => {
                            const row = listRef.current?.querySelector(
                              `[data-doc-row-path="${CSS.escape(e.relPath)}"][data-doc-row-dir="1"]`,
                            ) as HTMLElement | null;
                            row?.scrollIntoView({ block: 'center', behavior: 'smooth' });
                          }, 260);
                        } else {
                          openDoc(e.relPath);
                        }
                      })
                    }
                    onKeyDown={(ev) => {
                      if (ev.key === 'Enter' || ev.key === ' ') {
                        ev.preventDefault();
                        handleRowClick(() => {
                          if (e.isDir) {
                            expandAncestors(e.relPath);
                            setExpanded((prev) => ({ ...prev, [e.relPath]: true }));
                          } else {
                            openDoc(e.relPath);
                          }
                        });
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
                      {e.isDir ? <Folder size={16} strokeWidth={1.8} /> : <FileText size={16} strokeWidth={1.8} />}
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
                      {e.isDir ? e.name : stripDocExtension(e.name)}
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
                      {e.isDir ? '目录' : (getParentRelPath(e.relPath) || '根目录')}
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
              {renderNodes(tree, 0)}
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
            className="ap-drop-dot"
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
            className="ap-drop-dot"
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

      {/* 拖拽幽灵：窄块靠右贴齐原行（宽 = 行宽 × 0.7、高 32px），左侧让出插入线与左端圆点可见区；纵向由 rAF 直接写 transform 跟随手指 */}
      {drag && (
        <div
          ref={ghostRef}
          className="ap-drag-ghost"
          style={{
            position: 'fixed',
            left: drag.left,
            width: drag.width,
            top: drag.startY - drag.grabOffsetY,
            height: GHOST_HEIGHT_PX,
            zIndex: 90,
            pointerEvents: 'none',
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            padding: `0 8px 0 ${drag.padLeft}px`,
            boxSizing: 'border-box',
            borderRadius: 9,
            background: 'var(--surface)',
            border: '1.5px solid var(--accent)',
            boxShadow: '0 6px 16px rgba(0,0,0,0.26)',
            color: 'var(--text-1)',
            fontSize: 'calc(13px * var(--fs))',
            fontWeight: 600,
            overflow: 'hidden',
            whiteSpace: 'nowrap',
            willChange: 'transform',
          }}
        >
          {drag.srcIsDir ? (
            <Folder size={16} strokeWidth={1.9} style={{ color: 'var(--accent)', flexShrink: 0 }} />
          ) : (
            <FileText size={15} strokeWidth={1.9} style={{ color: 'var(--accent)', flexShrink: 0 }} />
          )}
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', flex: 1, minWidth: 0 }}>
            {drag.srcName}
          </span>
          <GripVertical size={13} strokeWidth={2} style={{ color: 'var(--text-3)', flexShrink: 0, opacity: 0.8 }} />
        </div>
      )}

      {/* 移动中的全屏遮罩：移动快时只闪一下，慢时也明确告知「正在处理」并拦截误触，避免卡死般的无反馈 */}
      {moving && (
        <div
          role="status"
          aria-live="polite"
          aria-label="正在移动，请稍候"
          className="ap-fade-in"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 88,
            display: 'grid',
            placeItems: 'center',
            background: 'var(--backdrop-mask)',
            pointerEvents: 'auto',
          }}
        >
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 10,
              padding: '18px 26px',
              borderRadius: 14,
              background: 'var(--surface)',
              border: '0.5px solid var(--line)',
              boxShadow: '0 10px 30px rgba(0,0,0,0.28)',
            }}
          >
            <Loader2 size={22} strokeWidth={2} className="ap-spin" style={{ color: 'var(--accent)' }} />
            <span style={{ fontSize: 'calc(13px * var(--fs))', color: 'var(--text-2)' }}>
              正在移动…
            </span>
          </div>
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
              title={
                pinnedDocs.includes(actionEntry.relPath)
                  ? '取消收藏'
                  : actionEntry.isDir
                    ? '收藏置顶目录'
                    : '收藏置顶'
              }
              desc={
                pinnedDocs.includes(actionEntry.relPath)
                  ? '从收藏置顶分区移除'
                  : actionEntry.isDir
                    ? '在知识库顶部单独展示，点击可展开并定位到该目录'
                    : '在知识库顶部单独展示，快速打开'
              }
              onSelect={() => void requestTogglePin(actionEntry)}
            />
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
            <ActionRow
              icon={<FolderInput size={18} strokeWidth={1.9} />}
              color="var(--accent)"
              bg="var(--accent-soft)"
              title={actionEntry.isDir ? '移动到其它目录…' : '移动到…'}
              desc="选择目标目录，一步完成跨目录移动，无需拖拽"
              onSelect={() => {
                const entry = actionEntry;
                setActionEntry(null);
                setMoveTargetEntry(entry);
              }}
            />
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

      {/* 「移动到…」目标目录选择面板：逐级下钻选择目录，一步完成跨目录移动 */}
      <MoveToSheet
        open={!!moveTargetEntry}
        entry={moveTargetEntry}
        entries={docsTree}
        docOrder={workspace.meta.docOrder}
        busy={moving}
        onClose={() => setMoveTargetEntry(null)}
        onConfirm={(targetDir) => {
          const entry = moveTargetEntry;
          if (!entry) return;
          setMoveTargetEntry(null);
          void applyMove(entry.relPath, targetDir);
        }}
      />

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

      {/* 知识星球关系图谱全屏抽屉 */}
      <KnowledgePlanetSheet
        open={planetOpen}
        onClose={() => setPlanetOpen(false)}
        onOpenDoc={(relPath) => openDoc(relPath)}
      />

      {/* 文档阅读 / 编辑抽屉 */}
      <DocReaderDrawer relPath={readingRelPath} onClose={() => setReadingRelPath(null)} />

      {/* 右下角悬浮按钮：与待办 / 随手记 / 复盘统一 44px 正圆规格，图标用 Plus；点击打开「新建文档 / 新建目录」面板 */}
      <button
        type="button"
        onClick={() => setCreatorOpen(true)}
        aria-label="新建文档"
        title="新建文档或目录"
        className="m-fab-bottom ap-ease"
        style={{
          position: 'absolute',
          right: 18,
          width: 44,
          height: 44,
          borderRadius: 999,
          border: 0,
          background: 'var(--accent)',
          color: 'var(--accent-ink)',
          display: 'grid',
          placeItems: 'center',
          boxShadow: 'var(--shadow-md)',
          zIndex: 30,
          cursor: 'pointer',
        }}
      >
        <Plus size={21} strokeWidth={2.2} />
      </button>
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
        width: 36,
        height: 36,
        flexShrink: 0,
        display: 'grid',
        placeItems: 'center',
        border: 0,
        background: 'transparent',
        color: 'var(--text-3)',
        borderRadius: 8,
        cursor: 'pointer',
        padding: 0,
        // 视觉保持 18px 图标不变，命中区扩大到 36px 便于拇指点击
        margin: '0 -2px',
      }}
    >
      <MoreVertical size={18} strokeWidth={2.1} />
    </button>
  );
}
