import { useEffect, useMemo, useState } from 'react';
import { Check, Folder, FolderInput } from 'lucide-react';
import { BottomSheet, SheetHeader } from '@/components/sheet';
import {
  buildDocTree,
  getParentRelPath,
  type DocEntry,
  type DocOrderMap,
} from '@/domain/docs';

/** 扁平目录树行：目录按树遍历顺序列出，缩进体现层级，一次点击即选中 */
interface DirRow {
  relPath: string;
  name: string;
  depth: number;
}

/**
 * 「移动到…」目标目录选择面板：
 * 扁平列出全部目录（含「根目录」），选中目标后一次确认即完成跨目录移动。
 * 不依赖拖拽与落点精度，是手机上最稳的跨目录移动入口。
 */
export function MoveToSheet(props: {
  open: boolean;
  /** 被移动的文件或目录 */
  entry: DocEntry | null;
  /** 当前知识库索引（docsTree） */
  entries: DocEntry[];
  /** 目录自定义顺序，保证目录展开层级与首页一致 */
  docOrder?: DocOrderMap;
  /** 移动执行中：禁用确认与关闭 */
  busy: boolean;
  onClose: () => void;
  /** 确认移动：目标目录 relPath（根目录为空串） */
  onConfirm: (targetDirRelPath: string) => void;
}) {
  const { open, entry, entries, docOrder, busy, onClose, onConfirm } = props;
  /** 当前选中的目标目录（空串 = 根目录）；打开时默认选中「根目录」或原目录的同级 */
  const [selected, setSelected] = useState('');

  // 每次打开时重置选择：默认选中根目录，让用户一眼看到可选范围
  useEffect(() => {
    if (!open || !entry) return;
    setSelected('');
  }, [open, entry]);

  /** 全部目录（按树遍历顺序，带深度），排除被移动目录自身及其子树 */
  const dirRows = useMemo<DirRow[]>(() => {
    const tree = buildDocTree(entries, 'manual', docOrder);
    const out: DirRow[] = [];
    const srcRel = entry?.relPath ?? '';
    const srcIsDir = !!entry?.isDir;
    const walk = (nodes: typeof tree, depth: number) => {
      for (const node of nodes) {
        if (!node.entry.isDir) continue;
        // 不能把目录移到自己的子树里
        if (srcIsDir && (node.entry.relPath === srcRel || node.entry.relPath.startsWith(`${srcRel}/`))) {
          continue;
        }
        out.push({ relPath: node.entry.relPath, name: node.entry.name, depth });
        walk(node.children, depth + 1);
      }
    };
    walk(tree, 0);
    return out;
  }, [entries, docOrder, entry]);

  const originDir = entry ? getParentRelPath(entry.relPath) : '';
  /** 当前选择是否就是原目录（无意义的选择，禁用确认） */
  const sameAsOrigin = !!entry && selected === originDir;
  /** 每个候选目录里的直接子项数，用于辅助判断是不是空目录 */
  const childCountMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const e of entries) {
      const p = getParentRelPath(e.relPath);
      map.set(p, (map.get(p) ?? 0) + 1);
    }
    return map;
  }, [entries]);

  return (
    <BottomSheet
      open={open}
      onClose={() => {
        if (!busy) onClose();
      }}
      compact
      autoHeight
      maxHeight="84%"
      label="移动到"
    >
      <SheetHeader
        title={entry ? `移动${entry.isDir ? '目录' : '文档'}到…` : '移动到…'}
        onCancel={onClose}
        cancelText="取消"
      />

      {/* 说明：一次点击选中目标目录，底部确认 */}
      <div
        style={{
          padding: '8px 16px',
          fontSize: 'calc(11.5px * var(--fs))',
          color: 'var(--text-3)',
          borderBottom: '1px solid var(--hairline-soft)',
          flexShrink: 0,
        }}
      >
        选择一个目标目录（可滚动），再点底部确认
      </div>

      {/* 目录树列表：扁平展示全部目录，缩进表达层级 */}
      <div
        className="m-scroll"
        style={{
          flex: '1 1 auto',
          minHeight: dirRows.length > 0 ? 120 : 0,
          maxHeight: '50vh',
          overflowY: 'auto',
          padding: '6px 8px',
          display: 'flex',
          flexDirection: 'column',
          gap: 2,
        }}
      >
        {/* 根目录选项 */}
        <DirOption
          label="根目录"
          depth={0}
          selected={selected === ''}
          disabled={busy}
          isRoot
          subLabel={sameAsOrigin ? '当前位置' : undefined}
          onSelect={() => setSelected('')}
        />
        {dirRows.map((d) => (
          <DirOption
            key={d.relPath}
            label={d.name}
            depth={d.depth + 1}
            selected={selected === d.relPath}
            disabled={busy}
            subLabel={
              d.relPath === originDir
                ? '当前位置'
                : (childCountMap.get(d.relPath) ?? 0) === 0
                  ? '空目录'
                  : undefined
            }
            onSelect={() => setSelected(d.relPath)}
          />
        ))}
        {dirRows.length === 0 && (
          <div
            style={{
              padding: '4px 10px 10px',
              fontSize: 'calc(11.5px * var(--fs))',
              color: 'var(--text-4)',
            }}
          >
            还没有子目录，只能移动到根目录
          </div>
        )}
      </div>

      {/* 底部确认区 */}
      <div
        style={{
          padding: '10px 14px calc(14px + env(safe-area-inset-bottom, 0px))',
          borderTop: '1px solid var(--hairline-soft)',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
          flexShrink: 0,
        }}
      >
        {entry && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 'calc(11.5px * var(--fs))',
              color: 'var(--text-3)',
              minWidth: 0,
            }}
          >
            <FolderInput size={13} strokeWidth={2} style={{ flexShrink: 0 }} />
            <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              将「{entry.isDir ? entry.name : entry.name}」移动到「{selected || '根目录'}」
            </span>
          </div>
        )}
        <button
          type="button"
          onClick={() => onConfirm(selected)}
          disabled={busy || sameAsOrigin}
          className="ap-btn-primary"
          style={{
            width: '100%',
            border: 0,
            padding: '11px 0',
            borderRadius: 12,
            fontSize: 'calc(14px * var(--fs))',
            fontWeight: 600,
            cursor: busy || sameAsOrigin ? 'default' : 'pointer',
            opacity: busy || sameAsOrigin ? 0.5 : 1,
          }}
        >
          {busy ? '移动中…' : sameAsOrigin ? '当前已在原目录' : '移动到这里'}
        </button>
      </div>
    </BottomSheet>
  );
}

/** 目录树中的单行选项：缩进 + 目录图标 + 名称 + 选中标记 */
function DirOption(props: {
  label: string;
  depth: number;
  selected: boolean;
  disabled: boolean;
  isRoot?: boolean;
  subLabel?: string;
  onSelect: () => void;
}) {
  const padLeft = 10 + Math.min(props.depth, 6) * 14;
  return (
    <button
      type="button"
      onClick={props.onSelect}
      disabled={props.disabled}
      className="ap-tap"
      style={{
        width: '100%',
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        padding: `11px 10px 11px ${padLeft}px`,
        borderRadius: 10,
        textAlign: 'left',
        background: props.selected ? 'var(--accent-soft)' : 'transparent',
        boxShadow: props.selected ? 'inset 0 0 0 1.5px var(--accent)' : 'none',
        color: 'var(--text-1)',
        transition: 'background 120ms ease',
      }}
    >
      <Folder
        size={17}
        strokeWidth={1.9}
        style={{
          flexShrink: 0,
          color: props.isRoot ? 'var(--text-3)' : 'var(--accent)',
          opacity: props.selected ? 1 : 0.85,
        }}
      />
      <span
        style={{
          flex: 1,
          minWidth: 0,
          fontSize: 'calc(13.5px * var(--fs))',
          fontWeight: props.selected ? 600 : 500,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
      >
        {props.label}
      </span>
      {props.subLabel && (
        <span
          style={{
            fontSize: 'calc(11px * var(--fs))',
            color: 'var(--text-4)',
            flexShrink: 0,
          }}
        >
          {props.subLabel}
        </span>
      )}
      {props.selected && (
        <Check size={16} strokeWidth={2.4} style={{ color: 'var(--accent)', flexShrink: 0 }} />
      )}
    </button>
  );
}
