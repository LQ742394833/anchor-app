/**
 * 移动端版本更新日志（离线内置）。
 *
 * 适用场景：设置 → 当前版本 / 关于锚点 内展示「本版本及历史版本有哪些变更」，
 * 不依赖网络（离线可用），也不与 PC 端 CHANGELOG.md 混用（两端版本号体系独立）。
 *
 * 协作对象：`SettingsSheet` 的「更新日志」子页；`services/updater.ts` 的版本号展示。
 * 维护约定：发版时在数组头部追加新条目，`version` 与 `package.json` 的 version 保持一致。
 */

/** 单条变更（一条 = 一个用户可感知的改动点） */
export interface ChangelogItem {
  /** 变更类别：新增 / 修复 / 优化 */
  type: 'feat' | 'fix' | 'opt';
  /** 变更描述（面向用户，不使用内部实现术语） */
  text: string;
}

/** 单个版本的更新内容 */
export interface ChangelogEntry {
  /** 版本号（不带前导 v） */
  version: string;
  /** 发布日期（YYYY-MM-DD） */
  date: string;
  /** 版本标题（一句话概括本版主题） */
  title: string;
  /** 变更条目列表 */
  items: ChangelogItem[];
}

/** 变更类别中文标签 */
export const CHANGELOG_TYPE_LABEL: Record<ChangelogItem['type'], string> = {
  feat: '新增',
  fix: '修复',
  opt: '优化',
};

/**
 * 更新日志（按版本倒序，首项为当前版本）。
 * 版本号需与 package.json 的 version 保持同步，否则「当前版本」找不到对应条目。
 */
export const CHANGELOG: ReadonlyArray<ChangelogEntry> = [
  {
    version: '1.1.0',
    date: '2026-12-24',
    title: '知识库全能力 + 项目看板 + 设置改版',
    items: [
      { type: 'feat', text: '知识库支持 PDF / HTML 只读预览（HTML 预览禁用脚本执行），编辑仅支持 Markdown' },
      { type: 'feat', text: '知识库新增新建文档 / 新建目录、重命名、创建副本、收藏置顶、复制引用链接' },
      { type: 'feat', text: '全局搜索支持检索知识库文档（标题 / 路径 / 正文片段），点击直接打开阅读' },
      { type: 'feat', text: '待办新增「项目看板」：横向多列看板、完成进度、列内直接新建待办；新建待办时可直接创建项目' },
      { type: 'feat', text: '设置改为分组列表 + 二级详情：主题设置、字体设置、Gitee 同步、存储空间、关于锚点、更新日志' },
      { type: 'feat', text: '存储空间支持分项清理（文档 / PDF / 图片 / 离线资源），清除缓存保留未推送的本地编辑' },
      { type: 'opt', text: '顶栏精简为搜索 / 立即同步 / 设置三个入口' },
      { type: 'opt', text: '知识库拖拽排序新增贯穿整行的插入指示线，并支持目录改名与排序调整' },
      { type: 'opt', text: '强调色 5 档在所有诗境皮肤下统一生效；浅色 / 深色 / 自动三态可自由切换' },
      { type: 'fix', text: '修复目录改名后旧目录节点残留在目录索引中的问题' },
      { type: 'fix', text: '修复目录树中长文件名挤压前后操作按钮、以及竖排省略号显示问题' },
    ],
  },
  {
    version: '1.0.1',
    date: '2026-12-23',
    title: '移动端首个原生包与知识库基础能力',
    items: [
      { type: 'feat', text: 'Android 原生壳接入更新检查（GitHub Release），启动后自动提示新版本' },
      { type: 'feat', text: '知识库支持目录树、按需阅读与编辑、冲突副本、图片附件压缩上传' },
      { type: 'feat', text: '知识库支持长按拖拽排序与跨目录移动' },
      { type: 'feat', text: 'Gitee 同步配置支持令牌明文显示，并在本地保留配置镜像避免重新配置' },
      { type: 'opt', text: '复盘、待办、顶部罗盘、深色模式与 Markdown 样式全面对齐 PC 端' },
    ],
  },
];

/** 根据版本号查找对应更新日志（找不到返回 null） */
export function getChangelogByVersion(version: string): ChangelogEntry | null {
  const clean = version.trim().replace(/^v/i, '');
  return CHANGELOG.find((entry) => entry.version === clean) ?? null;
}

/** 取当前版本的更新日志（找不到则回退到最新一条） */
export function getCurrentChangelog(version: string): ChangelogEntry | null {
  return getChangelogByVersion(version) ?? CHANGELOG[0] ?? null;
}
