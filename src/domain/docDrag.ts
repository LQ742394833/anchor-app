import { getParentRelPath } from './docs';

/**
 * 知识库拖拽落点解析（纯函数，便于单测）：
 * 依据落点目标行类型、拖动来源类型与手指在目标行内的纵向比例，给出唯一的落点意图。
 *
 * 约定（与目录树渲染顺序保持一致：同层目录恒在文件之前）：
 * - 目录拖到目录行：上下边缘 20% 为插入线（同级排序），中间 60% 为移入该目录内部；
 * - 文件拖到目录行：整行都是「移入该目录」，不再用上下窄边做插入，避免手指一抖就误判；
 * - 文件拖到文件行：上下各 50% 插入到该文件前/后（同目录排序或跨目录移动并定位）；
 * - 目录拖到不同父目录下的文件行：移入该文件所在目录；
 * - 目录拖到同目录文件行：不产生落点（目录恒在文件之前，无法相对文件排序）。
 */
export type DropZone =
  | { kind: 'inside'; dirRelPath: string }
  | { kind: 'before' | 'after'; targetRelPath: string; parentDir: string };

/** 目录行上下边缘判定为「插入线」的比例阈值（中间即「移入」） */
export const DIR_EDGE_RATIO = 0.2;

/** 拖拽落点解析入参 */
export interface ResolveDropZoneParams {
  /** 被拖动的节点路径 */
  srcRelPath: string;
  /** 被拖动的是否为目录 */
  srcIsDir: boolean;
  /** 落点目标行的路径 */
  targetRelPath: string;
  /** 落点目标行是否为目录 */
  targetIsDir: boolean;
  /** 手指在目标行内的纵向比例（0 = 行顶，1 = 行底） */
  ratio: number;
}

/**
 * 解析落点意图；返回 null 表示落点无效（不显示插入线/高亮，松手不执行任何操作）。
 */
export function resolveDropZone(params: ResolveDropZoneParams): DropZone | null {
  const { srcRelPath, srcIsDir, targetRelPath, targetIsDir, ratio } = params;
  if (!targetRelPath || targetRelPath === srcRelPath) return null;
  // 不能把目录拖进自己的子树
  if (srcIsDir && targetRelPath.startsWith(`${srcRelPath}/`)) return null;

  const targetParent = getParentRelPath(targetRelPath);
  const srcParent = getParentRelPath(srcRelPath);

  if (targetIsDir) {
    if (!srcIsDir) {
      // 文件经过目录行：整行视为移入，消除「移入 / 插到目录前」的抖动
      return { kind: 'inside', dirRelPath: targetRelPath };
    }
    if (ratio < DIR_EDGE_RATIO) {
      return { kind: 'before', targetRelPath, parentDir: targetParent };
    }
    if (ratio > 1 - DIR_EDGE_RATIO) {
      return { kind: 'after', targetRelPath, parentDir: targetParent };
    }
    return { kind: 'inside', dirRelPath: targetRelPath };
  }

  // 落点是文件行
  if (!srcIsDir) {
    return { kind: ratio < 0.5 ? 'before' : 'after', targetRelPath, parentDir: targetParent };
  }
  // 目录拖到文件行：同目录内无法相对文件排序；跨目录则移入该文件所在目录
  if (targetParent === srcParent) return null;
  if (targetParent.startsWith(`${srcRelPath}/`)) return null;
  return { kind: 'inside', dirRelPath: targetParent };
}

/**
 * 落点意图的稳定字符串键：用于比对「落点是否发生变化」，避免每帧重复 setState 触发整页重渲染。
 */
export function dropZoneKey(zone: DropZone | null): string {
  if (!zone) return '';
  if (zone.kind === 'inside') return `in:${zone.dirRelPath}`;
  return `${zone.kind}:${zone.targetRelPath}`;
}
