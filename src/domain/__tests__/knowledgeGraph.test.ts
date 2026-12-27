import { describe, expect, it } from 'vitest';
import type { DocEntry } from '../docs';
import {
  MAX_PLANET_ZOOM,
  MIN_PLANET_ZOOM,
  buildKnowledgeGraphFromLocal,
  buildPlanetLayoutNodes,
  classifyPlanetArchetype,
  computeArcControlPoint,
  computeFitAllCamera,
  computeGalaxyAnchors,
  computePlanetVisualScale,
  doesLabelBoxOverlap,
  extractMarkdownDocTargets,
  hashPathToSeed,
  sampleQuadraticBezier,
  screenToWorld,
  seededNoise,
  stepPlanetLayout,
  worldToScreen,
} from '../knowledgeGraph';

function makeFile(relPath: string, size = 120, updatedAt = 1700000000000): DocEntry {
  const parts = relPath.split('/');
  return {
    relPath,
    name: parts[parts.length - 1],
    isDir: false,
    updatedAt,
    size,
  };
}

function makeDir(relPath: string): DocEntry {
  const parts = relPath.split('/');
  return {
    relPath,
    name: parts[parts.length - 1],
    isDir: true,
    updatedAt: 0,
    size: 0,
  };
}

describe('extractMarkdownDocTargets', () => {
  it('解析相对链接、父目录跳转、尖括号含空格路径、标题与锚点，并跳过图片与代码块', () => {
    const content = [
      '# 概览',
      '参考 [架构](./arch.md#设计) 和 [总纲](../index.md "总纲")。',
      '还有 [带空格](<./my notes/spec (v1).md>) 以及 [手册](./manual.pdf)。',
      '跳过图片 ![示意图](./arch.md) 与嵌套图片 ![[图]说明](./other.md)。',
      '跳过外链 [官网](https://example.com/a.md) 与纯锚点 [本页](#概览)。',
      '跳过行内代码 `[示例](./ignored.md)` 和 `` `[双反引号](./ignored2.md)` ``。',
      '```md',
      '[围栏内不解析](./fenced.md)',
      '```',
    ].join('\n');

    const targets = extractMarkdownDocTargets('guide/start.md', content);
    expect(targets).toEqual([
      'guide/arch.md',
      'index.md',
      'guide/my notes/spec (v1).md',
      'guide/manual.pdf',
    ]);
  });
});

describe('buildKnowledgeGraphFromLocal', () => {
  it('合并 cachedDocs 与 linkIndex 构建节点、去重聚合边权并统计出入度', () => {
    const docsTree: DocEntry[] = [
      makeDir('guide'),
      makeFile('index.md'),
      makeFile('guide/arch.md'),
      makeFile('guide/manual.pdf'),
      makeFile('orphan.md'),
      makeFile('assets/logo.png'), // 非受管文档，应忽略
    ];

    const payload = buildKnowledgeGraphFromLocal({
      docsTree,
      cachedDocs: {
        // 含重复链接、自指链接、悬空链接
        'index.md':
          '[架构](./guide/arch.md) [再看架构](./guide/arch.md) [自己](./index.md) [不存在](./ghost.md)',
      },
      linkIndex: {
        // index.md 已被 cachedDocs 覆盖，不应使用过期 linkIndex
        'index.md': ['orphan.md'],
        // guide/arch.md 未缓存正文，回退使用 linkIndex
        'guide/arch.md': ['guide/manual.pdf', 'index.md'],
      },
    });

    expect(payload.galaxies).toHaveLength(1);
    expect(payload.galaxies[0].docCount).toBe(4);
    expect(payload.nodes.map((n) => n.path).sort()).toEqual([
      'guide/arch.md',
      'guide/manual.pdf',
      'index.md',
      'orphan.md',
    ]);

    const edgeToArch = payload.edges.find(
      (e) => e.source === 'index.md' && e.target === 'guide/arch.md',
    );
    expect(edgeToArch?.weight).toBe(2);
    expect(payload.edges).toHaveLength(3);

    const byPath = new Map(payload.nodes.map((n) => [n.path, n]));
    expect(byPath.get('index.md')).toMatchObject({ outDegree: 1, inDegree: 1 });
    expect(byPath.get('guide/arch.md')).toMatchObject({ outDegree: 2, inDegree: 1 });
    expect(byPath.get('guide/manual.pdf')).toMatchObject({ isPdf: true, inDegree: 1, outDegree: 0 });
    expect(byPath.get('orphan.md')).toMatchObject({ inDegree: 0, outDegree: 0 });
  });

  it('支持按顶层目录聚类为多个星系且保留跨目录边', () => {
    const docsTree: DocEntry[] = [
      makeFile('root.md'),
      makeFile('design/a.md'),
      makeFile('tech/b.md'),
    ];
    const payload = buildKnowledgeGraphFromLocal({
      docsTree,
      cachedDocs: {
        'design/a.md': '[技术](../tech/b.md)',
      },
      clusterByFolder: true,
    });

    expect(payload.galaxies).toHaveLength(3);
    expect(payload.edges).toEqual([{ source: 'design/a.md', target: 'tech/b.md', weight: 1 }]);
  });
});

describe('classifyPlanetArchetype & 确定性种子', () => {
  it('按入度/出度与 PDF 类型正确划分四种天体形态', () => {
    expect(classifyPlanetArchetype({ isPdf: true, inDegree: 6, outDegree: 0 }).planetArchetype).toBe(
      'crystal',
    );
    const hub = classifyPlanetArchetype({ isPdf: false, inDegree: 5, outDegree: 2 });
    expect(hub.planetArchetype).toBe('gas-giant');
    expect(hub.hasRing).toBe(true);
    expect(hub.hasMoon).toBe(true);

    const planet = classifyPlanetArchetype({ isPdf: false, inDegree: 1, outDegree: 1 });
    expect(planet.planetArchetype).toBe('terrestrial');
    expect(planet.hasRing).toBe(false);
    expect(planet.hasMoon).toBe(true);

    const rocky = classifyPlanetArchetype({ isPdf: false, inDegree: 0, outDegree: 0 });
    expect(rocky.planetArchetype).toBe('rocky');
    expect(rocky.hasRing).toBe(false);
    expect(rocky.hasMoon).toBe(false);
  });

  it('hashPathToSeed 与 seededNoise 保持确定性且落在合法区间', () => {
    const s1 = hashPathToSeed('guide/arch.md');
    const s2 = hashPathToSeed('guide/arch.md');
    expect(s1).toBe(s2);
    expect(s1).toBeGreaterThanOrEqual(1);
    expect(s1).toBeLessThanOrEqual(100000);

    const n = seededNoise(s1);
    expect(n).toBeGreaterThanOrEqual(0);
    expect(n).toBeLessThan(1);
  });
});

describe('布局、相机与几何辅助函数', () => {
  it('buildPlanetLayoutNodes 增量保留既有节点坐标，stepPlanetLayout 驱动力导向并锁定拖拽节点', () => {
    const payload = buildKnowledgeGraphFromLocal({
      docsTree: [makeFile('a.md'), makeFile('b.md'), makeFile('c.md')],
      cachedDocs: {
        'a.md': '[b](./b.md) [c](./c.md)',
        'b.md': '[c](./c.md)',
      },
    });
    const anchors = computeGalaxyAnchors(payload.galaxies);
    const anchorMap = new Map(anchors.map((a) => [a.id, a]));
    const first = buildPlanetLayoutNodes(payload, anchors);

    const pinned = first.nodeMap.get('a.md')!;
    const pinnedX = pinned.baseX;
    const pinnedY = pinned.baseY;

    const speed = stepPlanetLayout({
      nodes: first.nodes,
      edges: payload.edges,
      nodeMap: first.nodeMap,
      anchorMap,
      alpha: 0.9,
      draggedPath: 'a.md',
    });
    expect(speed).toBeGreaterThan(0);
    expect(pinned.baseX).toBe(pinnedX);
    expect(pinned.baseY).toBe(pinnedY);

    // 增量合并保留已有坐标
    const second = buildPlanetLayoutNodes(payload, anchors, first.nodeMap);
    expect(second.nodeMap.get('b.md')!.baseX).toBe(first.nodeMap.get('b.md')!.baseX);
  });

  it('大规模图谱（327 星球 / 178 航线）预热与收敛后节点不会爆炸式弹飞，fit-all 仍能覆盖绝大多数星球', () => {
    // 回归：随机近邻两星在 1/distSq 斥力下会被瞬间弹到数万像素外，
    // 导致全图包围盒失真、fit-all 相机被钳到最小缩放、星球缩成 1px 小点（star map 空屏）
    const N = 327;
    const docsTree: DocEntry[] = [];
    for (let i = 0; i < N; i += 1) {
      docsTree.push(makeFile(`folder-${i % 7}/doc-${i}.md`));
    }
    let seed = 22 * 7919;
    const rnd = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    const cachedDocs: Record<string, string> = {};
    let edgeCount = 0;
    while (edgeCount < 178) {
      const a = Math.floor(rnd() * N);
      const b = Math.floor(rnd() * N);
      if (a === b) continue;
      const srcPath = `folder-${a % 7}/doc-${a}.md`;
      const target = `../folder-${b % 7}/doc-${b}.md`;
      if (cachedDocs[srcPath]?.includes(`(${target})`)) continue;
      cachedDocs[srcPath] = `${cachedDocs[srcPath] ?? ''} [x](${target})`;
      edgeCount += 1;
    }
    const payload = buildKnowledgeGraphFromLocal({
      docsTree,
      cachedDocs,
      workspaceName: '知识库星系',
    });
    expect(payload.nodes).toHaveLength(N);
    expect(payload.edges).toHaveLength(178);

    const anchors = computeGalaxyAnchors(payload.galaxies);
    const anchorMap = new Map(anchors.map((a) => [a.id, a]));
    const { nodes, nodeMap } = buildPlanetLayoutNodes(payload, anchors);

    // 与组件一致：45 步预热 + sim 0.2 继续收敛
    let alpha = 1;
    for (let i = 0; i < 45; i += 1) {
      stepPlanetLayout({ nodes, edges: payload.edges, nodeMap, anchorMap, alpha, draggedPath: null });
      alpha *= 0.935;
    }
    let sim = 0.2;
    for (let f = 0; f < 400 && sim > 0.0025; f += 1) {
      stepPlanetLayout({ nodes, edges: payload.edges, nodeMap, anchorMap, alpha: sim, draggedPath: null });
      sim *= 0.94;
    }

    let maxAbs = 0;
    for (const n of nodes) {
      expect(Number.isFinite(n.baseX)).toBe(true);
      expect(Number.isFinite(n.baseY)).toBe(true);
      maxAbs = Math.max(maxAbs, Math.abs(n.baseX), Math.abs(n.baseY));
    }
    // 修复前该种子会弹到 1.7 万像素外；有护栏后应全部收拢在常规星图半径内
    expect(maxAbs).toBeLessThan(4000);

    // fit-all 视角下绝大部分星球必须落在可视视口内（覆盖不足即视为空屏）
    const cam = computeFitAllCamera(nodes, 390, 748, { top: 12, bottom: 56, left: 12, right: 12 });
    let inView = 0;
    for (const n of nodes) {
      const p = worldToScreen(n.baseX, n.baseY, 390, 748, cam);
      if (p.x >= 0 && p.x <= 390 && p.y >= 0 && p.y <= 748) inView += 1;
    }
    expect(inView / nodes.length).toBeGreaterThan(0.85);
  });

  it('computeFitAllCamera、坐标互转、贝塞尔曲线与标题碰撞检测口径正确', () => {
    const payload = buildKnowledgeGraphFromLocal({
      docsTree: [makeFile('a.md'), makeFile('b.md')],
      cachedDocs: { 'a.md': '[b](./b.md)' },
    });
    const anchors = computeGalaxyAnchors(payload.galaxies);
    const { nodes } = buildPlanetLayoutNodes(payload, anchors);

    const cam = computeFitAllCamera(nodes, 390, 640);
    expect(cam.scale).toBeGreaterThanOrEqual(MIN_PLANET_ZOOM);
    expect(cam.scale).toBeLessThanOrEqual(MAX_PLANET_ZOOM);

    // 传入可见区域内边距（顶栏/底部缩放条遮挡）时：包围盒中心应落在可见区域中心而非画布中心
    // 与 computeFitAllCamera 同口径取带 radius + 环/外包留白的包围盒
    let minBX = Infinity;
    let maxBX = -Infinity;
    let minBY = Infinity;
    let maxBY = -Infinity;
    for (const n of nodes) {
      const pad = n.radius + (n.hasRing ? 28 : 16);
      minBX = Math.min(minBX, n.baseX - pad);
      maxBX = Math.max(maxBX, n.baseX + pad);
      minBY = Math.min(minBY, n.baseY - pad);
      maxBY = Math.max(maxBY, n.baseY + pad);
    }
    const bboxCenterX = (minBX + maxBX) / 2;
    const bboxCenterY = (minBY + maxBY) / 2;
    const insetCam = computeFitAllCamera(nodes, 390, 640, { top: 120, bottom: 80 });
    expect(insetCam.scale).toBeGreaterThanOrEqual(MIN_PLANET_ZOOM);
    expect(insetCam.scale).toBeLessThanOrEqual(MAX_PLANET_ZOOM);
    // 可见区域纵向范围 [120, 560]，中心 = 340（比画布中心 320 下移 20px）
    const insetScreen = worldToScreen(bboxCenterX, bboxCenterY, 390, 640, insetCam);
    expect(insetScreen.x).toBeCloseTo(195, 5);
    expect(insetScreen.y).toBeCloseTo(340, 5);
    // 无遮挡时包围盒中心严格映射到画布中心
    const plainScreen = worldToScreen(bboxCenterX, bboxCenterY, 390, 640, cam);
    expect(plainScreen.x).toBeCloseTo(195, 5);
    expect(plainScreen.y).toBeCloseTo(320, 5);

    const world = screenToWorld(180, 260, 390, 640, cam);
    const back = worldToScreen(world.x, world.y, 390, 640, cam);
    expect(back.x).toBeCloseTo(180, 5);
    expect(back.y).toBeCloseTo(260, 5);

    expect(computePlanetVisualScale(0.5)).toBeGreaterThan(1);
    expect(computePlanetVisualScale(2.5)).toBeLessThan(1);

    // 双向边控制点应分离为不同侧
    const c1 = computeArcControlPoint(0, 0, 100, 0, true);
    const c2 = computeArcControlPoint(100, 0, 0, 0, true);
    expect(c1.cy).toBeCloseTo(-c2.cy, 5);
    expect(Math.abs(c1.cy)).toBeGreaterThan(0);

    const mid = sampleQuadraticBezier(0, 0, 50, 20, 100, 0, 0.5);
    expect(mid.x).toBeCloseTo(50, 5);
    expect(mid.y).toBeCloseTo(10, 5);
    expect(Math.hypot(mid.ux, mid.uy)).toBeCloseTo(1, 5);

    const boxA = { left: 10, right: 80, top: 20, bottom: 36 };
    const boxOverlap = { left: 75, right: 120, top: 22, bottom: 38 };
    const boxFar = { left: 200, right: 260, top: 20, bottom: 36 };
    expect(doesLabelBoxOverlap(boxOverlap, [boxA])).toBe(true);
    expect(doesLabelBoxOverlap(boxFar, [boxA])).toBe(false);
  });
});
