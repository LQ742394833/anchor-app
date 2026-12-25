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
    version: '1.8.0',
    date: '2026-12-25',
    title: '诗境纸色升级 + 图片与排版容错',
    items: [
      { type: 'feat', text: '11 套诗境皮肤纸面底色、正文对比度与主按钮强调色整体精修，暖纸系皮肤的玻璃高光与投影层次更细腻' },
      { type: 'feat', text: 'Markdown 排版语义升级：提示块改用专属语义配色，行内代码改用中性墨底不再与链接撞色，四级及以下标题层级更清晰，中文斜体改为着重号，纯印皮肤零底色填充' },
      { type: 'feat', text: '代码块支持按逻辑行折行，长行续行自动悬挂缩进，不再被横向挤出屏幕' },
      { type: 'fix', text: '修复图片路径含圆括号、空格或说明文字含嵌套方括号时图片不加载并残留原始语法的问题' },
      { type: 'feat', text: '支持安全的居中/左右对齐排版块（段落、div、center 与 HTML 标题），HTML 块级标题也能被目录识别' },
      { type: 'feat', text: '目录与图片资源扫描补齐 HTML 标题与全部安全图片目标' },
      { type: 'opt', text: '与 Flutter 原生端版本号统一为 1.8.0' },
    ],
  },
  {
    version: '1.7.0',
    date: '2026-12-25',
    title: '目录浮层修复 + 交互细节打磨',
    items: [
      { type: 'fix', text: '修复知识库预览页「目录」悬浮面板错位、被正文裁切与遮挡的问题：面板改为固定在右上角的浮层，带半透明遮罩，点击空白处即可收起' },
      { type: 'feat', text: '目录面板支持按标题层级缩进，层级结构一目了然' },
      { type: 'opt', text: '与 Flutter 原生端版本号统一为 1.7.0' },
    ],
  },
  {
    version: '1.6.0',
    date: '2026-12-25',
    title: '知识星球关系图谱 + 附件格式补齐',
    items: [
      { type: 'feat', text: '知识库新增「知识星球」关系图谱：把文档之间的引用关系画成可拖拽、可缩放的星图，一眼看清哪些知识是枢纽、哪些是孤岛' },
      { type: 'feat', text: '星球支持按文件夹自动分簇、四类天体视觉分级（核心枢纽行星 / 关联行星 / 独立孤星 / PDF 晶星），并可用搜索框飞跃定位到任意文档' },
      { type: 'feat', text: '一键「扫描全库建图」：自动拉取未缓存的文档正文并补全航线，不需要手动逐篇打开' },
      { type: 'feat', text: '支持 .bmp 与 .avif 两种图片附件：与 PC 端互通的这两种格式图片现在可以正常识别、预览与上传' },
      { type: 'opt', text: '浏览器不支持 avif 编码时，上传会自动回退到其他常见格式，不会失败' },
    ],
  },
  {
    version: '1.5.0',
    date: '2026-12-24',
    title: '同步数据源三选一：Gitee / GitHub / GitLab',
    items: [
      { type: 'feat', text: '同步设置新增「数据源」三选一：除 Gitee 外，现在也可以选 GitHub 或 GitLab 作为同步仓库' },
      { type: 'feat', text: 'GitHub 支持超过 1MB 的图片 / PDF 附件写入：小文件照常上传，大文件自动改走分块提交，不再因大小限制失败' },
      { type: 'feat', text: 'GitLab 支持多级分组路径（group/sub/repo），项目路径整段填写即可识别' },
      { type: 'feat', text: '可直接粘贴完整仓库地址：按当前数据源自动截取路径，填错平台地址会明确提示' },
      { type: 'opt', text: '同步设置里的标题、仓库路径提示、令牌说明与通道说明随所选数据源自动切换，测试连接与错误提示同步显示对应平台名称' },
      { type: 'opt', text: '设置页与知识库的同步入口文案随当前数据源显示；备份导出提示改为「不含同步令牌」' },
    ],
  },
  {
    version: '1.4.0',
    date: '2026-12-24',
    title: '提醒来了 + 回收站 + 复盘归档',
    items: [
      { type: 'feat', text: '设置新增「回收站」：被删除的待办与随手记会先留在这里，可逐条恢复、彻底删除或一键清空' },
      { type: 'feat', text: '复盘页新增「归档」：一键把当前周期的复盘报告写入知识库「复盘/周复盘」等对应目录，已存在时先确认再覆盖' },
      { type: 'feat', text: '每天首次打开应用时弹出「今日摘要」：一眼看到今日待办、已逾期、未排期与今日已完成数量' },
      { type: 'feat', text: 'Android 原生端新增待办到期本地提醒：到点弹出系统通知，未授权时在待办页顶部给出开启引导' },
    ],
  },
  {
    version: '1.3.1',
    date: '2026-12-24',
    title: '旧机型兼容性兜底：不再白屏',
    items: [
      { type: 'fix', text: '修复部分 Android 手机安装后白屏：系统 WebView 版本过低时改为显示可读的「启动诊断」页面，给出更新 WebView 的指引与诊断信息，不再整页空白' },
      { type: 'fix', text: '启动阶段发生异常时直接展示错误信息与「重新加载」按钮，便于定位问题' },
      { type: 'opt', text: '为旧版 WebView 补齐脚本运行时能力，并降低脚本语法目标，提升老旧机型启动成功率' },
    ],
  },
  {
    version: '1.3.0',
    date: '2026-12-24',
    title: '数据安全感 + 效率提升 + 细节打磨',
    items: [
      // P0 数据安全感
      { type: 'feat', text: '设置新增「导出备份」与「从备份恢复」：导出 JSON 备份文件（不含 Gitee 令牌），恢复前校验文件并二次确认' },
      { type: 'feat', text: '待办删除后 Toast 提供「撤销」按钮，可在数秒内恢复刚删除的待办' },
      { type: 'feat', text: '离线状态实时可见：断网时顶部状态点转为「离线」，恢复联网后自动同步本地改动并提示' },
      // P1 效率提升
      { type: 'feat', text: '待办列表新增「改期」快捷入口：今天 / 明天 / 本周末 / 下周一 / 清除排期，一步完成调整' },
      { type: 'feat', text: '搜索新增「最近搜索」：自动记住最近 8 条关键词，点击即可复搜，可一键清除' },
      { type: 'feat', text: '顶部同步状态点可直接点击进入同步设置；异常时在旁边显示「离线」「待推送 N」「超 48h 未同步」' },
      { type: 'fix', text: '复盘页移除无法分享到微信的系统分享按钮（与复制按钮尺寸不统一），保留复制 Markdown 汇报' },
      // P2 细节打磨
      { type: 'feat', text: '随手记支持一键「转文档」：内容原样写入知识库 notes/ 目录，文件名称自动生成' },
      { type: 'feat', text: '长按主屏图标新增快捷方式：新建待办、新建随手记、直达知识库' },
      // 优化
      { type: 'opt', text: '知识库目录展开 / 收起新增平滑高度过渡动画，箭头旋转同步跟随（系统「减弱动态效果」下自动关闭）' },
      { type: 'opt', text: '知识库空状态区分「未配置同步」与「已配置但暂无索引」，并提供「去配置同步」直达按钮' },
      { type: 'opt', text: '文档搜索明确提示正文检索范围（仅覆盖已打开过的文档），避免误以为漏搜' },
      { type: 'opt', text: '顶部罗盘去掉重复的今日完成计数，改为细进度条展示完成比例' },
      { type: 'opt', text: '复盘热力日历默认只显示包含今天的一周（7 天），点「展开全部」查看完整周期' },
      { type: 'opt', text: '知识库拖拽时的浮动行缩小并靠右贴合，插入位置指示线不再被遮挡' },
      { type: 'opt', text: '文档预览的文内目录改为悬浮在正文右上角，不再占用正文开头空间' },
      { type: 'opt', text: '知识库移动进行中改为全屏遮罩与加载提示，避免误触' },
    ],
  },
  {
    version: '1.2.0',
    date: '2026-12-24',
    title: '知识库拖拽体感重做 + 目录置顶 + iOS 分享',
    items: [
      { type: 'feat', text: '知识库新增「移动到…」目标目录选择面板，一步完成跨目录移动，不再依赖长按拖拽' },
      { type: 'feat', text: '移动 / 排序成功后 Toast 新增「撤销」按钮，可在数秒内撤回误操作' },
      { type: 'feat', text: '知识库收藏置顶支持目录：目录与文件都可置顶，置顶目录点击可展开并定位到目录树' },
      { type: 'feat', text: 'iOS 设置新增「分享给好友」，直接调起系统分享面板把应用链接发给微信好友（仅 iOS 显示）' },
      { type: 'opt', text: '拖拽排序重做：触屏长按更跟手、自动滚屏加速、文件可插入到目录前后、落点判定更稳' },
      { type: 'opt', text: '文件与目录行高加大、操作按钮命中区增大，减少误触与点不中' },
      { type: 'opt', text: 'Gitee 同步设置改为整行输入框、令牌眼睛图标内嵌在输入框末尾，保存改为输入即自动保存' },
      { type: 'opt', text: '「测试连接」缩为窄按钮并前置到「立即双向同步」左侧，按钮区更紧凑' },
      { type: 'opt', text: '复盘完成率竖向水深计去掉「完成率」文字，高度更紧凑' },
    ],
  },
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
