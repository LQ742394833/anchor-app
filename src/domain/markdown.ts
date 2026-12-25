export interface RichTextNode {
  type?: string;
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: Array<{ type: string; attrs?: Record<string, unknown> }>;
  content?: RichTextNode[];
}

export type CalloutType = 'note' | 'tip' | 'important' | 'warning' | 'caution';
export type TableColumnAlign = 'left' | 'center' | 'right' | null;
export type ImageAlign = 'left' | 'center' | 'right';

export interface FrontmatterEntry {
  key: string;
  value: string;
}

export interface ParsedFrontmatter {
  raw: string;
  entries: FrontmatterEntry[];
  body: string;
  /** 前置元数据占据的原始行数（含首尾 `---` 行），用于校准行号与 TOC */
  lineCount: number;
}

export interface FootnoteDef {
  id: string;
  text: string;
}

export interface MarkdownRenderOptions {
  resolveImageSrc?: (src: string) => string;
  addHeadingIds?: boolean;
  /** 可选代码高亮回调函数（由知识库/导出按需传入，避免领域层静态引入高亮重依赖） */
  highlightCode?: (code: string, lang: string) => string;
  /** 是否允许渲染站内相对文档链接与文内锚点（默认开启） */
  allowInternalLinks?: boolean;
  /** 是否在阅读/分屏预览/导出态为带图注（title）的独立图片渲染可见 `<figcaption>`（编辑态保持裸 `<img>` 供 TipTap 解析） */
  renderImageCaptions?: boolean;
  /** 渲染语言，用于提示块默认标题与文内目录标题双语适配 */
  lang?: 'zh' | 'en';
  /** 是否在顶层块级 HTML 元素上输出 `data-source-line`（1-based 源码行号，默认 false，专供分屏航线定位） */
  includeSourceLines?: boolean;
}

export interface CodeFenceState {
  char: '`' | '~';
  length: number;
  lang: string;
}

/** 内置高频表情短码字典，供渲染器与所见即所得输入补全共用 */
export const EMOJI_SHORTCODES: Record<string, string> = {
  rocket: '🚀',
  sparkles: '✨',
  bulb: '💡',
  fire: '🔥',
  memo: '📝',
  bug: '🐛',
  star: '⭐',
  heart: '❤️',
  tada: '🎉',
  warning: '⚠️',
  check: '✅',
  white_check_mark: '✅',
  x: '❌',
  bookmark: '🔖',
  pushpin: '📌',
  pin: '📌',
  link: '🔗',
  lock: '🔒',
  key: '🔑',
  zap: '⚡',
  clock: '⏱️',
  calendar: '📅',
  folder: '📁',
  file: '📄',
  books: '📚',
  pencil: '✏️',
  wrench: '🔧',
  hammer: '🔨',
  gear: '⚙️',
  package: '📦',
  chart: '📊',
  mag: '🔍',
  bell: '🔔',
  eyes: '👀',
  thumbsup: '👍',
  '+1': '👍',
  thumbsdown: '👎',
  '-1': '👎',
  clap: '👏',
  ok_hand: '👌',
  point_right: '👉',
  construction: '🚧',
  shield: '🛡️',
  trophy: '🏆',
  target: '🎯',
  compass: '🧭',
  anchor: '⚓',
};

/** 高频表情短码对应的中文名称与拼音检索别名表（支持 `:火箭` / `:huojian` / `:rocket` 多语补全） */
export const EMOJI_SEARCH_ALIASES: Record<string, string[]> = {
  rocket: ['火箭', '发布', '上线', '启动', 'huojian', 'fabu'],
  sparkles: ['闪光', '亮点', '新功能', '优化', 'shanguang', 'liangdian'],
  bulb: ['灯泡', '灵感', '想法', '提示', 'dengpao', 'linggan', 'tishi'],
  fire: ['火', '热门', '重点', '紧急', 'huo', 'remen'],
  memo: ['备忘', '笔记', '记录', '文档', 'beiwang', 'biji', 'jilu'],
  bug: ['虫子', '缺陷', '故障', '修复', 'quexian', 'xiufu'],
  star: ['星星', '收藏', '精选', 'xingxing', 'shoucang'],
  heart: ['爱心', '喜欢', '感谢', 'aixin', 'xihuan'],
  tada: ['庆祝', '礼花', '恭喜', '完成', 'qingzhu', 'lihua'],
  warning: ['警告', '注意', '风险', 'jinggao', 'zhuyi'],
  check: ['对勾', '通过', '完成', '已办', 'duigou', 'wancheng'],
  white_check_mark: ['完成', '勾选', '确认', 'wancheng', 'queren'],
  x: ['叉号', '错误', '禁止', '取消', 'cuowu', 'jinzhi'],
  bookmark: ['书签', '标记', 'shuqian', 'biaoji'],
  pushpin: ['图钉', '置顶', '固定', 'tuding', 'zhiding'],
  pin: ['图钉', '固定', '置顶', 'guding', 'zhiding'],
  link: ['链接', '关联', '引用', 'lianjie', 'guanlian'],
  lock: ['锁', '加密', '安全', '隐私', 'suo', 'anquan'],
  key: ['钥匙', '密钥', '关键', 'yaoshi', 'miyao', 'guanjian'],
  zap: ['闪电', '性能', '极速', 'shandian', 'xingneng'],
  clock: ['时钟', '耗时', '计时', '时间', 'shizhong', 'shijian'],
  calendar: ['日历', '日程', '日期', '排期', 'rili', 'richeng'],
  folder: ['文件夹', '目录', 'wenjianjia', 'mulu'],
  file: ['文件', '文档', 'wenjian', 'wendang'],
  books: ['书籍', '知识库', '参考', 'shuji', 'zhishiku'],
  pencil: ['铅笔', '编辑', '修改', 'qianbi', 'bianji'],
  wrench: ['扳手', '工具', '配置', '维护', 'banshou', 'peizhi'],
  hammer: ['锤子', '构建', '重构', 'chuizi', 'goujian'],
  gear: ['齿轮', '设置', '系统', 'chilun', 'shezhi'],
  package: ['包裹', '依赖', '打包', '发布', 'dabao', 'yilai'],
  chart: ['图表', '数据', '统计', 'tubiao', 'shuju', 'tongji'],
  mag: ['放大镜', '搜索', '查找', '排查', 'sousuo', 'chazhao'],
  bell: ['铃铛', '提醒', '通知', 'lingdang', 'tixing', 'tongzhi'],
  eyes: ['眼睛', '关注', '评审', '查看', 'yanjing', 'pingshen'],
  thumbsup: ['点赞', '赞', '同意', 'dianzan', 'zan'],
  '+1': ['加一', '点赞', '同意', '赞', 'dianzan'],
  thumbsdown: ['踩', '反对', '不同意', 'fandui'],
  '-1': ['减一', '反对', 'fandui'],
  clap: ['鼓掌', '赞赏', '棒', 'guzhang'],
  ok_hand: ['好的', '没问题', 'haode'],
  point_right: ['指右', '下一步', '参考', 'xiayibu'],
  construction: ['施工', '进行中', '开发中', 'shigong', 'kaifa'],
  shield: ['盾牌', '防护', '安全', 'dunpai', 'anquan'],
  trophy: ['奖杯', '里程碑', '成就', 'jiangbei', 'lichengbei'],
  target: ['靶心', '目标', '聚焦', 'mubiao', 'jujiao'],
  compass: ['指南针', '导航', '方向', 'zhinanzhen', 'daohang'],
  anchor: ['锚点', '锚定', '固定', 'maodian', 'maoding'],
};

const CALLOUT_LABELS_DEFAULT: Record<CalloutType, string> = {
  note: 'Note',
  tip: 'Tip',
  important: 'Important',
  warning: 'Warning',
  caution: 'Caution',
};

/** 五类提示块的中文默认标题表，供阅读态与导出态双语一致呈现 */
const CALLOUT_LABELS_ZH: Record<CalloutType, string> = {
  note: '说明',
  tip: '提示',
  important: '重要',
  warning: '注意',
  caution: '警示',
};

/** 五类提示块阅读态精简内联 SVG 语义图标，确保阅读态、导出态与编辑态外观统一 */
const CALLOUT_ICONS_SVG: Record<CalloutType, string> = {
  note: '<svg class="ap-callout-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>',
  tip: '<svg class="ap-callout-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/></svg>',
  important: '<svg class="ap-callout-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/></svg>',
  warning: '<svg class="ap-callout-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>',
  caution: '<svg class="ap-callout-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="7.86 2 16.14 2 22 7.86 22 16.14 16.14 22 7.86 22 2 16.14 2 7.86 7.86 2"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>',
};

/** 对纯文本执行 HTML 实体转义，阻断 XSS 注入 */
export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * 将已高亮/转义的代码 HTML 按逻辑换行拆分为逐行 `.ap-code-line` 块，
 * 供折行状态下实现续行悬挂缩进（2ch），并正确闭合与重开跨行的语法 `<span>`。
 * 注意：定义在 markdown.ts 内避免 codeHighlight.ts 反向依赖造成循环导入。
 */
export function wrapCodeHtmlIntoLines(html: string): string {
  const src = html || '';
  const openTags: string[] = [];
  const tokenRe = /(<span\b[^>]*>|<\/span>|\n)/g;
  let out = '<span class="ap-code-line">';
  let lastIndex = 0;
  let m: RegExpExecArray | null;

  while ((m = tokenRe.exec(src)) !== null) {
    if (m.index > lastIndex) {
      out += src.slice(lastIndex, m.index);
    }
    const tok = m[0];
    if (tok === '\n') {
      if (openTags.length > 0) {
        out += '</span>'.repeat(openTags.length);
      }
      out += '</span><span class="ap-code-line">';
      if (openTags.length > 0) {
        out += openTags.join('');
      }
    } else if (tok === '</span>') {
      if (openTags.length > 0) {
        openTags.pop();
        out += tok;
      }
    } else {
      openTags.push(tok);
      out += tok;
    }
    lastIndex = tokenRe.lastIndex;
  }

  if (lastIndex < src.length) {
    out += src.slice(lastIndex);
  }
  if (openTags.length > 0) {
    out += '</span>'.repeat(openTags.length);
  }
  out += '</span>';
  return out;
}

/** 校验并规范化外部安全链接（仅允许 http / https / mailto 协议） */
export function sanitizeHref(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  try {
    const u = new URL(s);
    if (u.protocol === 'http:' || u.protocol === 'https:' || u.protocol === 'mailto:') {
      return u.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export interface SanitizedMarkdownHref {
  href: string;
  kind: 'external' | 'anchor' | 'doc';
}

/** 校验 Markdown 链接目标，区分外部安全链接、文内 `#章节` 锚点与站内相对 `.md` 文档链接 */
export function sanitizeMarkdownHref(raw: string): SanitizedMarkdownHref | null {
  const s = (raw || '').trim();
  if (!s) return null;
  const external = sanitizeHref(s);
  if (external) {
    return { href: external, kind: 'external' };
  }
  if (s.startsWith('#') && s.length > 1) {
    return { href: s, kind: 'anchor' };
  }
  // 禁止危险协议与协议相对 URL（如 javascript:、vbscript:、data:、//evil.com）
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(s) || s.startsWith('//')) {
    return null;
  }
  // 允许站内相对文档路径（如 ./guide.md、../架构/存储.markdown#概览、./手册.pdf）
  const pathWithoutHash = s.split('#')[0] || '';
  if (/\.(?:md|markdown|pdf)$/i.test(pathWithoutHash)) {
    return { href: s, kind: 'doc' };
  }
  return null;
}

/** 校验并规范化图片源路径（支持安全 Base64 Data URL、http(s) 外链、本地相对/绝对/file:// 路径） */
export function sanitizeImageSrc(raw: string): string | null {
  const s = (raw || '').trim();
  if (!s) return null;
  if (/^data:image\/(png|jpe?g|gif|webp|svg\+xml|bmp|avif);base64,/i.test(s)) {
    return s;
  }
  if (/^https?:\/\//i.test(s)) {
    try {
      return new URL(s).toString();
    } catch {
      return null;
    }
  }
  // 允许外部文档中的本地 file:// URI 与 Windows 盘符绝对路径（渲染时由后端只读位图接口转为 Data URL）
  if (/^file:\/\//i.test(s) || /^[a-zA-Z]:[\\/]/.test(s)) {
    return s;
  }
  // 合法工作区或外部根相对/绝对图片路径（例如 ../attachments/img.png、设计.assets/a.png、/Users/.../a.png）
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(s) && !s.startsWith('//')) {
    return s;
  }
  return null;
}

/** 解析 CommonMark 围栏代码块起始行（支持 3 个及以上反引号或波浪线，允许最多 3 空格缩进） */
export function matchCodeFenceStart(line: string): CodeFenceState | null {
  const m = line.match(/^[ ]{0,3}(`{3,}|~{3,})(.*)$/);
  if (!m) return null;
  const marker = m[1];
  const char = marker[0] as '`' | '~';
  const info = m[2] ?? '';
  // CommonMark 规范：反引号围栏的 info 字符串中不能再出现反引号
  if (char === '`' && info.includes('`')) return null;
  const lang = info.trim().split(/\s+/)[0]?.replace(/[^a-zA-Z0-9_+#.-]/g, '') ?? '';
  return { char, length: marker.length, lang };
}

/** 判断指定行是否为当前围栏代码块的合法关闭行（同类字符且长度不小于开围栏） */
export function isCodeFenceClose(line: string, fence: CodeFenceState): boolean {
  const trimmed = line.match(/^[ ]{0,3}(`{3,}|~{3,})[ \t]*$/);
  if (!trimmed) return false;
  const marker = trimmed[1];
  return marker[0] === fence.char && marker.length >= fence.length;
}

/** 解析文档顶部标准 YAML 前置元数据块（`--- ... ---`），避免误判正文中的水平分割线 */
export function extractFrontmatter(markdown: string): ParsedFrontmatter | null {
  const normalized = (markdown || '').replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  if (lines.length < 3) return null;
  if (!/^---[ \t]*$/.test(lines[0])) return null;

  let closeIdx = -1;
  for (let idx = 1; idx < lines.length; idx += 1) {
    if (/^---[ \t]*$/.test(lines[idx])) {
      closeIdx = idx;
      break;
    }
  }
  if (closeIdx <= 1) return null;

  const rawLines = lines.slice(1, closeIdx);
  const entries: FrontmatterEntry[] = [];
  let hasKeyValue = false;

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const kv = rawLine.match(/^([a-zA-Z0-9_\u4e00-\u9fff-]+)\s*:\s*(.*)$/);
    if (kv) {
      hasKeyValue = true;
      entries.push({ key: kv[1].trim(), value: kv[2].trim() });
    } else if (/^\s*-\s+/.test(rawLine) && entries.length > 0) {
      const itemVal = rawLine.replace(/^\s*-\s+/, '').trim();
      const prev = entries[entries.length - 1];
      prev.value = prev.value ? `${prev.value}, ${itemVal}` : itemVal;
    } else {
      // 存在非 YAML 键值结构的普通正文行，判定不是前置元数据而是普通分割线
      return null;
    }
  }

  if (!hasKeyValue) return null;
  const raw = rawLines.join('\n');
  const body = lines.slice(closeIdx + 1).join('\n');
  return {
    raw,
    entries,
    body,
    lineCount: closeIdx + 1,
  };
}

/** 解析 Markdown 图片或链接括号内的目标路径：支持 `<含空格路径>` 以及尾部可选 `"标题"` */
export function parseMarkdownImageTarget(rawTarget: string): string {
  let cleaned = (rawTarget || '').trim();
  if (!cleaned) return '';
  if (cleaned.startsWith('<')) {
    const closeIdx = cleaned.indexOf('>');
    if (closeIdx > 0) {
      return cleaned.slice(1, closeIdx).trim();
    }
  }
  const titleIdx = cleaned.search(/\s+["']/);
  if (titleIdx > 0) {
    cleaned = cleaned.slice(0, titleIdx).trim();
  }
  return cleaned;
}

interface ParsedImageSpec {
  src: string;
  title: string;
  width: string;
  align: ImageAlign | '';
}

/** 解析图片目标中的路径、可选标题图注及尾部 `{width=... align=...}` 扩展属性 */
function parseMarkdownImageSpec(rawTarget: string, rawAttrs?: string): ParsedImageSpec {
  const cleaned = (rawTarget || '').trim();
  let src = '';
  let rest = '';
  if (cleaned.startsWith('<')) {
    const closeIdx = cleaned.indexOf('>');
    if (closeIdx > 0) {
      src = cleaned.slice(1, closeIdx).trim();
      rest = cleaned.slice(closeIdx + 1).trim();
    } else {
      src = cleaned;
    }
  } else {
    const titleIdx = cleaned.search(/\s+["']/);
    if (titleIdx > 0) {
      src = cleaned.slice(0, titleIdx).trim();
      rest = cleaned.slice(titleIdx).trim();
    } else {
      src = cleaned;
    }
  }

  let title = '';
  const titleMatch = rest.match(/^["']([\s\S]*?)["']$/);
  if (titleMatch) {
    // 反转义序列化时写入的 \" / \' / \\，避免往返叠增反斜杠
    title = titleMatch[1].replace(/\\(["'\\])/g, '$1').trim();
  }

  let width = '';
  let align: ImageAlign | '' = '';
  if (rawAttrs) {
    const wMatch = rawAttrs.match(/\bwidth\s*=\s*["']?(\d{1,4}(?:%|px))["']?/i);
    if (wMatch) {
      width = wMatch[1].toLowerCase();
    }
    const aMatch = rawAttrs.match(/\balign\s*=\s*["']?(left|center|right)["']?/i);
    if (aMatch) {
      align = aMatch[1].toLowerCase() as ImageAlign;
    }
  }

  return { src, title, width, align };
}

/** 反转义 HTML 属性或标签文本中的基础字符实体，避免安全重拼装时发生双重转义 */
function decodeBasicHtmlEntities(raw: string): string {
  if (!raw || !raw.includes('&')) return raw;
  return raw
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&#x27;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&');
}

/** 从 HTML 标签属性串中大小写不敏感地读取指定属性值（兼容双引号、单引号与无引号写法） */
function extractHtmlAttr(attrStr: string, name: string): string {
  if (!attrStr) return '';
  const re = new RegExp(
    `(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>` + '`' + `]+))`,
    'i',
  );
  const m = attrStr.match(re);
  if (!m) return '';
  const val = m[1] ?? m[2] ?? m[3] ?? '';
  return decodeBasicHtmlEntities(val).trim();
}

/** 从 HTML 标签属性或内联样式中提取合法的三态文本/媒体对齐值 */
function parseSafeHtmlAlign(attrStr: string): ImageAlign | '' {
  if (!attrStr) return '';
  const direct = extractHtmlAttr(attrStr, 'align').toLowerCase();
  if (direct === 'left' || direct === 'center' || direct === 'right') {
    return direct;
  }
  const styleVal = extractHtmlAttr(attrStr, 'style');
  if (styleVal) {
    const m = styleVal.match(/\btext-align\s*:\s*(left|center|right)\b/i);
    if (m) {
      return m[1].toLowerCase() as ImageAlign;
    }
  }
  return '';
}

/** 安全解析 HTML `<img>` 标签属性（仅提取 src/alt/title/width/zoom/align，丢弃一切事件与未知属性） */
function parseSafeHtmlImgTag(
  attrStr: string,
  fallbackAlign: ImageAlign | '' = '',
): { src: string; alt: string; spec: ParsedImageSpec } | null {
  const src = extractHtmlAttr(attrStr, 'src');
  if (!src) return null;
  const alt = extractHtmlAttr(attrStr, 'alt');
  const title = extractHtmlAttr(attrStr, 'title');

  let width = '';
  const rawWidth = extractHtmlAttr(attrStr, 'width');
  if (rawWidth) {
    if (/^\d{1,4}$/.test(rawWidth)) {
      width = `${rawWidth}px`;
    } else if (/^\d{1,4}(?:%|px)$/i.test(rawWidth)) {
      width = rawWidth.toLowerCase();
    }
  }

  const rawStyle = extractHtmlAttr(attrStr, 'style');
  if (!width && rawStyle) {
    const wStyle = rawStyle.match(/(?:^|;|\s)width\s*:\s*(\d{1,4}(?:%|px))\b/i);
    if (wStyle) {
      width = wStyle[1].toLowerCase();
    } else {
      const zStyle = rawStyle.match(/\bzoom\s*:\s*(\d{1,3}(?:\.\d+)?)(%)?/i);
      if (zStyle) {
        const num = Number(zStyle[1]);
        if (Number.isFinite(num) && num > 0) {
          let pct = num;
          if (!zStyle[2] && num <= 10) {
            pct = num * 100;
          }
          const clamped = Math.min(100, Math.max(5, Math.round(pct)));
          width = `${clamped}%`;
        }
      }
    }
  }

  let align = parseSafeHtmlAlign(attrStr);
  if (!align && fallbackAlign) {
    align = fallbackAlign;
  }

  return {
    src,
    alt,
    spec: { src, title, width, align },
  };
}

interface ScannedMarkdownImage {
  end: number;
  alt: string;
  rawTarget: string;
  rawAttrs?: string;
}

/**
 * 从指定叹号索引处按平衡括号规则扫描单个 Markdown 图片语法 `![alt](target){attrs}`，
 * 完整兼容 `alt` 内含成对 `[...]` 方括号以及路径内含成对 `(...)` 圆括号（如 `image (1).png`）或 `<...>` 包裹。
 */
function scanMarkdownImageAt(src: string, bangIdx: number): ScannedMarkdownImage | null {
  const len = src.length;
  if (bangIdx < 0 || bangIdx + 4 >= len) return null;
  if (src[bangIdx] !== '!' || src[bangIdx + 1] !== '[') return null;
  if (isEscapedAt(src, bangIdx)) return null;

  // 1. 扫描成对方括号闭合的 alt 文本（不跨行）
  let i = bangIdx + 2;
  let bracketDepth = 1;
  while (i < len) {
    const ch = src[i];
    if (ch === '\n') return null;
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '[') {
      bracketDepth += 1;
    } else if (ch === ']') {
      bracketDepth -= 1;
      if (bracketDepth === 0) break;
    }
    i += 1;
  }
  if (bracketDepth !== 0 || i + 1 >= len || src[i + 1] !== '(') return null;
  const alt = src.slice(bangIdx + 2, i);

  // 2. 扫描括号内的目标路径与可选标题（支持 `<含括号路径>` 与普通成对圆括号路径）
  const targetStart = i + 2;
  let j = targetStart;
  while (j < len && (src[j] === ' ' || src[j] === '\t')) {
    j += 1;
  }
  if (j >= len || src[j] === '\n') return null;

  let closeParenIdx = -1;
  if (src[j] === '<') {
    j += 1;
    while (j < len && src[j] !== '\n') {
      if (src[j] === '\\') {
        j += 2;
        continue;
      }
      if (src[j] === '>') {
        j += 1;
        break;
      }
      j += 1;
    }
    let quoteChar = '';
    while (j < len && src[j] !== '\n') {
      const ch = src[j];
      if (ch === '\\') {
        j += 2;
        continue;
      }
      if (quoteChar) {
        if (ch === quoteChar) quoteChar = '';
      } else if (ch === '"' || ch === "'") {
        quoteChar = ch;
      } else if (ch === ')') {
        closeParenIdx = j;
        break;
      }
      j += 1;
    }
  } else {
    let parenDepth = 1;
    let quoteChar = '';
    while (j < len && src[j] !== '\n') {
      const ch = src[j];
      if (ch === '\\') {
        j += 2;
        continue;
      }
      if (quoteChar) {
        if (ch === quoteChar) quoteChar = '';
        j += 1;
        continue;
      }
      if ((ch === '"' || ch === "'") && j > targetStart && /\s/.test(src[j - 1])) {
        quoteChar = ch;
        j += 1;
        continue;
      }
      if (ch === '(') {
        parenDepth += 1;
      } else if (ch === ')') {
        parenDepth -= 1;
        if (parenDepth === 0) {
          closeParenIdx = j;
          break;
        }
      }
      j += 1;
    }
  }

  if (closeParenIdx < 0) return null;
  const rawTarget = src.slice(targetStart, closeParenIdx);
  let end = closeParenIdx + 1;
  let rawAttrs: string | undefined;

  // 3. 扫描紧随其后的可选 `{width=... align=...}` 扩展属性块
  if (end < len && src[end] === '{') {
    const closeBrace = src.indexOf('}', end + 1);
    if (closeBrace > end) {
      const attrCandidate = src.slice(end + 1, closeBrace);
      if (!attrCandidate.includes('\n') && !attrCandidate.includes('{')) {
        rawAttrs = attrCandidate;
        end = closeBrace + 1;
      }
    }
  }

  return { end, alt, rawTarget, rawAttrs };
}

/** 在文本中线性查找并替换全部合法 Markdown 图片语法 */
function replaceMarkdownImages(
  text: string,
  replacer: (hit: ScannedMarkdownImage) => string,
): string {
  if (!text.includes('![')) return text;
  let out = '';
  let cursor = 0;
  const len = text.length;
  while (cursor < len) {
    const bangIdx = text.indexOf('![', cursor);
    if (bangIdx < 0) {
      out += text.slice(cursor);
      break;
    }
    const hit = scanMarkdownImageAt(text, bangIdx);
    if (!hit) {
      out += text.slice(cursor, bangIdx + 2);
      cursor = bangIdx + 2;
      continue;
    }
    out += text.slice(cursor, bangIdx);
    out += replacer(hit);
    cursor = hit.end;
  }
  return out;
}

/** 判断单行是否为独立成块的单张 Markdown 图片语法 */
function matchStandaloneMarkdownImage(line: string): ScannedMarkdownImage | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith('![')) return null;
  const hit = scanMarkdownImageAt(trimmed, 0);
  if (hit && hit.end === trimmed.length) {
    return hit;
  }
  return null;
}

/**
 * 提取 Markdown 文档中引用的全部唯一安全图片源路径（跳过围栏代码块与行内代码），
 * 同时覆盖 `![alt](src)`（含括号路径与尖括号包裹）与单行/跨行 HTML `<img src="...">` 标签，
 * 返回值与 `markdownToHtml` 传入 `resolveImageSrc` 的键严格一致。
 */
export function extractMarkdownImageTargets(markdown: string): string[] {
  if (!markdown || (!markdown.includes('![') && !/<img\b/i.test(markdown))) {
    return [];
  }
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const nonFenceLines: string[] = [];
  let fence: CodeFenceState | null = null;
  for (const line of lines) {
    if (fence) {
      if (isCodeFenceClose(line, fence)) fence = null;
      continue;
    }
    const fStart = matchCodeFenceStart(line);
    if (fStart) {
      fence = fStart;
      continue;
    }
    nonFenceLines.push(line);
  }
  const cleaned = extractInlineCodeSpans(nonFenceLines.join('\n'), () => '');
  const results: string[] = [];
  const seen = new Set<string>();
  const pushSafe = (rawSrc: string) => {
    const safe = sanitizeImageSrc(rawSrc);
    if (safe && !seen.has(safe)) {
      seen.add(safe);
      results.push(safe);
    }
  };

  replaceMarkdownImages(cleaned, (hit) => {
    const spec = parseMarkdownImageSpec(hit.rawTarget, hit.rawAttrs);
    pushSafe(spec.src);
    return '';
  });

  const htmlImgRe = /<img\b([\s\S]*?)\/?>/gi;
  let m: RegExpExecArray | null;
  while ((m = htmlImgRe.exec(cleaned)) !== null) {
    const parsed = parseSafeHtmlImgTag(m[1]);
    if (parsed) {
      pushSafe(parsed.src);
    }
  }

  return results;
}

export interface MatchedHtmlBlockHeading {
  level: 1 | 2 | 3 | 4 | 5 | 6;
  align: ImageAlign | '';
  innerRaw: string;
  plainText: string;
  endIdx: number;
}

/** 识别块级单行或跨行 HTML 标题 `<h1~h6 ...>...</h1~h6>`，供正文渲染、右侧章节大纲与文内目录 1:1 共享 */
export function matchHtmlBlockHeading(
  lines: string[],
  startIdx: number,
): MatchedHtmlBlockHeading | null {
  if (startIdx < 0 || startIdx >= lines.length) return null;
  const openMatch = lines[startIdx].match(/^[ ]{0,3}<h([1-6])((?:\s[^>]*)?)>(.*)$/i);
  if (!openMatch) return null;
  const level = Number(openMatch[1]) as 1 | 2 | 3 | 4 | 5 | 6;
  const attrStr = openMatch[2] || '';
  const closeRe = new RegExp(`([\\s\\S]*?)<\\/h${level}>\\s*$`, 'i');

  let innerRaw = '';
  let endIdx = -1;
  const sameLineClose = openMatch[3].match(closeRe);
  if (sameLineClose) {
    innerRaw = sameLineClose[1];
    endIdx = startIdx;
  } else {
    const chunks: string[] = [openMatch[3]];
    const maxLookahead = Math.min(lines.length - 1, startIdx + 6);
    for (let j = startIdx + 1; j <= maxLookahead; j += 1) {
      const cur = lines[j];
      if (!cur.trim() || matchCodeFenceStart(cur)) break;
      const closeHit = cur.match(closeRe);
      if (closeHit) {
        chunks.push(closeHit[1]);
        innerRaw = chunks.join(' ');
        endIdx = j;
        break;
      }
      chunks.push(cur);
    }
  }
  if (endIdx < 0) return null;

  const plainText = decodeBasicHtmlEntities(innerRaw.replace(/<[^>]+>/g, ''))
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

  return {
    level,
    align: parseSafeHtmlAlign(attrStr),
    innerRaw: innerRaw.trim(),
    plainText,
    endIdx,
  };
}

/** 判断字符串指定位置前是否存在奇数个连续反斜杠（即当前字符已被 CommonMark 反斜杠转义） */
function isEscapedAt(text: string, index: number): boolean {
  let slashes = 0;
  let k = index - 1;
  while (k >= 0 && text[k] === '\\') {
    slashes += 1;
    k -= 1;
  }
  return slashes % 2 === 1;
}

/** 解析 CommonMark 行内代码片段（支持多反引号定界、跳过被反斜杠转义的反引号与首尾对称单空格剥离），返回占位替换后的字符串 */
function extractInlineCodeSpans(
  raw: string,
  onCode: (code: string) => string,
): string {
  let out = '';
  let i = 0;
  const len = raw.length;
  while (i < len) {
    if (raw[i] !== '`') {
      out += raw[i];
      i += 1;
      continue;
    }
    if (isEscapedAt(raw, i)) {
      out += raw[i];
      i += 1;
      continue;
    }
    let ticks = 0;
    while (i + ticks < len && raw[i + ticks] === '`') {
      ticks += 1;
    }
    const contentStart = i + ticks;
    let search = contentStart;
    let closeStart = -1;
    while (search < len) {
      if (raw[search] === '\n') break;
      if (raw[search] === '`') {
        let closeTicks = 0;
        while (search + closeTicks < len && raw[search + closeTicks] === '`') {
          closeTicks += 1;
        }
        if (closeTicks === ticks) {
          closeStart = search;
          break;
        }
        search += closeTicks;
        continue;
      }
      search += 1;
    }
    if (closeStart < 0) {
      out += raw.slice(i, contentStart);
      i = contentStart;
      continue;
    }
    let code = raw.slice(contentStart, closeStart);
    if (
      code.length >= 2 &&
      code.startsWith(' ') &&
      code.endsWith(' ') &&
      /[^ ]/.test(code)
    ) {
      code = code.slice(1, -1);
    }
    out += onCode(code);
    i = closeStart + ticks;
  }
  return out;
}

/** 提取行内数学公式 `$...$`（严格避免误伤 `$100` 等货币价格文本） */
function extractInlineMathSpans(
  raw: string,
  onMath: (latex: string) => string,
): string {
  let out = '';
  let i = 0;
  const len = raw.length;
  while (i < len) {
    if (raw[i] !== '$') {
      out += raw[i];
      i += 1;
      continue;
    }
    // 跳过转义的 \$ 或双 $$
    if (isEscapedAt(raw, i) || (i + 1 < len && raw[i + 1] === '$')) {
      out += raw[i];
      i += 1;
      continue;
    }
    // 开启 $ 后不能紧邻空白或行尾
    if (i + 1 >= len || /\s/.test(raw[i + 1])) {
      out += raw[i];
      i += 1;
      continue;
    }
    let search = i + 1;
    let closeIdx = -1;
    while (search < len) {
      if (raw[search] === '\n') break;
      if (raw[search] === '$' && raw[search - 1] !== '\\') {
        // 关闭 $ 前不能是空白，后不能紧邻数字（防 "$100 and $200" 误触发）
        const prevCh = raw[search - 1];
        const nextCh = search + 1 < len ? raw[search + 1] : '';
        if (!/\s/.test(prevCh) && !/\d/.test(nextCh)) {
          closeIdx = search;
          break;
        }
      }
      search += 1;
    }
    if (closeIdx < 0) {
      out += raw[i];
      i += 1;
      continue;
    }
    const latex = raw.slice(i + 1, closeIdx);
    if (!latex.trim()) {
      out += raw.slice(i, closeIdx + 1);
      i = closeIdx + 1;
      continue;
    }
    out += onMath(latex);
    i = closeIdx + 1;
  }
  return out;
}

/** 计算字符串中某字符的最长连续出现长度 */
function maxConsecutiveCharRun(text: string, ch: string): number {
  let maxRun = 0;
  let cur = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === ch) {
      cur += 1;
      if (cur > maxRun) maxRun = cur;
    } else {
      cur = 0;
    }
  }
  return maxRun;
}

/** 按 CommonMark 规范无损序列化行内代码（自动提升反引号数量并在边界填充单空格） */
function serializeInlineCode(code: string): string {
  const maxRun = maxConsecutiveCharRun(code, '`');
  const delim = '`'.repeat(maxRun + 1);
  const needsPad =
    code.startsWith('`') ||
    code.endsWith('`') ||
    (code.length > 0 && code.startsWith(' ') && code.endsWith(' ') && /[^ ]/.test(code));
  if (needsPad) {
    return `${delim} ${code} ${delim}`;
  }
  return `${delim}${code}${delim}`;
}

interface InlineRenderContext {
  footnotes: Map<string, FootnoteDef>;
  footnoteOrder: string[];
  /** 记录每个脚注被引用的次数，避免多次引用生成重复 `id="fnref-*"` */
  footnoteRefCounts: Map<string, number>;
}

/** 将行内白名单安全标签还原为真实 HTML（仅允许无属性闭合语义标签） */
function restoreSafeInlineTags(escaped: string): string {
  let s = escaped;
  s = s.replace(/&lt;br\s*\/?&gt;/gi, '<br>');
  s = s.replace(/&lt;u&gt;([\s\S]*?)&lt;\/u&gt;/gi, '<u>$1</u>');
  s = s.replace(/&lt;kbd&gt;([\s\S]*?)&lt;\/kbd&gt;/gi, '<kbd>$1</kbd>');
  s = s.replace(/&lt;sup&gt;([\s\S]*?)&lt;\/sup&gt;/gi, '<sup>$1</sup>');
  s = s.replace(/&lt;sub&gt;([\s\S]*?)&lt;\/sub&gt;/gi, '<sub>$1</sub>');
  s = s.replace(/&lt;(?:strong|b)&gt;([\s\S]*?)&lt;\/(?:strong|b)&gt;/gi, '<strong>$1</strong>');
  s = s.replace(/&lt;(?:em|i)&gt;([\s\S]*?)&lt;\/(?:em|i)&gt;/gi, '<em>$1</em>');
  s = s.replace(/&lt;(?:s|del)&gt;([\s\S]*?)&lt;\/(?:s|del)&gt;/gi, '<s>$1</s>');
  s = s.replace(/&lt;mark&gt;([\s\S]*?)&lt;\/mark&gt;/gi, '<mark>$1</mark>');
  return s;
}

/** 构造安全的 img HTML 片段；在阅读/导出模式下且存在图注时自动包裹 `<figure>/<figcaption>` */
function buildImageTagHtml(
  resolvedSrc: string,
  safeMdSrc: string,
  alt: string,
  spec: { title?: string; width?: string; align?: ImageAlign | '' },
  wrapCaption = false,
): string {
  const attrs = [
    `src="${escapeHtml(resolvedSrc)}"`,
    `alt="${escapeHtml(alt)}"`,
    `data-md-src="${escapeHtml(safeMdSrc)}"`,
  ];
  if (spec.title) {
    attrs.push(`title="${escapeHtml(spec.title)}"`);
  }
  if (spec.width) {
    attrs.push(`data-width="${escapeHtml(spec.width)}"`);
    attrs.push(`style="width:${escapeHtml(spec.width)}"`);
  }
  if (spec.align) {
    attrs.push(`data-align="${escapeHtml(spec.align)}"`);
  }
  attrs.push('loading="lazy"', 'decoding="async"');
  const imgTag = `<img ${attrs.join(' ')}>`;
  if (wrapCaption && spec.title) {
    const alignAttr = spec.align ? ` data-align="${escapeHtml(spec.align)}"` : '';
    return `<figure class="ap-img-figure"${alignAttr}>${imgTag}<figcaption>${escapeHtml(spec.title)}</figcaption></figure>`;
  }
  return imgTag;
}

/** 渲染行内 Markdown 语法（代码片段、行内公式、图片、安全 HTML 图片/链接、脚注、强调、上下标、安全标签与表情短码） */
function renderInlineMarkdown(
  raw: string,
  opts?: MarkdownRenderOptions,
  ctx?: InlineRenderContext,
  inlineOpts?: { collapseNewlines?: boolean; inheritedAlign?: ImageAlign | '' },
): string {
  const inheritedAlign = inlineOpts?.inheritedAlign || '';

  // 1. 优先提取行内代码片段（CommonMark 多反引号规范）
  const codePlaceholders: string[] = [];
  let work = extractInlineCodeSpans(raw, (code) => {
    const idx = codePlaceholders.length;
    codePlaceholders.push(`<code>${escapeHtml(code)}</code>`);
    return `\u0000CODE${idx}\u0000`;
  });

  // 1.1 提取行内 HTML <code>...</code> 标签并保护内部字符免受强调语法误伤
  if (/<code\b/i.test(work)) {
    work = work.replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, (_m, inner: string) => {
      const idx = codePlaceholders.length;
      codePlaceholders.push(`<code>${escapeHtml(decodeBasicHtmlEntities(inner))}</code>`);
      return `\u0000CODE${idx}\u0000`;
    });
  }

  // 1.15 剥离行内 HTML 注释 <!-- ... -->
  if (work.includes('<!--')) {
    work = work.replace(/<!--[\s\S]*?-->/g, '');
  }

  // 1.2 提取行内数学公式 $...$
  const mathPlaceholders: string[] = [];
  work = extractInlineMathSpans(work, (latex) => {
    const idx = mathPlaceholders.length;
    mathPlaceholders.push(
      `<span data-type="mathInline" data-latex="${escapeHtml(latex)}" class="ap-math-inline"><code>${escapeHtml(latex)}</code></span>`,
    );
    return `\u0000MATH${idx}\u0000`;
  });

  // 1.5 提取 Markdown 图片 ![alt](src){attrs}（支持成对括号路径、嵌套方括号 alt、尖括号含空格路径与尺寸/对齐属性）
  const imgPlaceholders: string[] = [];
  work = replaceMarkdownImages(work, (hit) => {
    const spec = parseMarkdownImageSpec(hit.rawTarget, hit.rawAttrs);
    if (!spec.align && inheritedAlign) {
      spec.align = inheritedAlign;
    }
    const safe = sanitizeImageSrc(spec.src);
    if (!safe) return escapeHtml(hit.alt || spec.src);
    const resolved = opts?.resolveImageSrc ? opts.resolveImageSrc(safe) : safe;
    const idx = imgPlaceholders.length;
    imgPlaceholders.push(buildImageTagHtml(resolved, safe, hit.alt, spec));
    return `\u0000IMG${idx}\u0000`;
  });

  // 1.6 提取单行/跨行安全 HTML <picture> 与 <img ... />（剥离一切事件属性，校验图片协议并接入本地 Data URL 映射）
  if (/<picture\b/i.test(work)) {
    work = work.replace(/<picture\b[^>]*>([\s\S]*?)<\/picture>/gi, (_m, inner: string) => {
      const imgHit = inner.match(/<img\b[\s\S]*?\/?>/i);
      return imgHit ? imgHit[0] : '';
    });
  }
  if (/<img\b/i.test(work)) {
    work = work.replace(/<img\b([\s\S]*?)\/?>/gi, (_full, attrStr: string) => {
      const parsed = parseSafeHtmlImgTag(attrStr, inheritedAlign);
      if (!parsed) return '';
      const safe = sanitizeImageSrc(parsed.src);
      if (!safe) return escapeHtml(parsed.alt);
      const resolved = opts?.resolveImageSrc ? opts.resolveImageSrc(safe) : safe;
      const idx = imgPlaceholders.length;
      imgPlaceholders.push(buildImageTagHtml(resolved, safe, parsed.alt, parsed.spec));
      return `\u0000IMG${idx}\u0000`;
    });
  }

  // 1.8 提取脚注引用 [^id]（跳过被反斜杠转义的 \[^id]，多次引用生成唯一 fnref ID）
  const fnPlaceholders: string[] = [];
  if (ctx && ctx.footnotes.size > 0) {
    work = work.replace(/\[\^([^\s\]]+)\]/g, (full, fnId: string, offset: number, srcStr: string) => {
      if (isEscapedAt(srcStr, offset)) return full;
      const def = ctx.footnotes.get(fnId);
      if (!def) return full;
      let orderIdx = ctx.footnoteOrder.indexOf(fnId);
      if (orderIdx < 0) {
        orderIdx = ctx.footnoteOrder.length;
        ctx.footnoteOrder.push(fnId);
      }
      const refCount = (ctx.footnoteRefCounts.get(fnId) ?? 0) + 1;
      ctx.footnoteRefCounts.set(fnId, refCount);
      const refId = refCount === 1 ? `fnref-${fnId}` : `fnref-${fnId}-${refCount}`;
      const num = orderIdx + 1;
      const previewPlain = markdownToPlainText(def.text) || def.text;
      const idx = fnPlaceholders.length;
      fnPlaceholders.push(
        `<sup class="ap-fn-ref" data-type="footnoteRef" data-fn-id="${escapeHtml(fnId)}"><a href="#fn-${escapeHtml(fnId)}" id="${escapeHtml(refId)}" data-fn-preview="${escapeHtml(previewPlain)}">[${num}]</a></sup>`,
      );
      return `\u0000FN${idx}\u0000`;
    });
  }

  // 1.9 提取 CommonMark 反斜杠转义 ASCII 标点，防止被后续链接/强调/公式/上下标语法误解析
  const escPlaceholders: string[] = [];
  work = work.replace(/\\([\\`*_{}[\]()#+\-.!~^=$|:])/g, (_m, ch: string) => {
    const idx = escPlaceholders.length;
    escPlaceholders.push(escapeHtml(ch));
    return `\u0000ESC${idx}\u0000`;
  });

  // 2. 提取 HTML <a href="...">...</a> 与 Markdown 链接 [label](url)（统一执行协议与相对文档路径安全校验）
  const linkPlaceholders: string[] = [];
  const allowInternal = opts?.allowInternalLinks !== false;
  const resolveSanitizedLink = (candidateUrl: string): ReturnType<typeof sanitizeMarkdownHref> => {
    if (allowInternal) {
      return sanitizeMarkdownHref(candidateUrl);
    }
    const ext = sanitizeHref(candidateUrl);
    if (ext) {
      return { href: ext, kind: 'external' };
    }
    return null;
  };

  if (/<a\b/i.test(work)) {
    work = work.replace(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi, (_m, attrStr: string, innerRaw: string) => {
      const rawHref = extractHtmlAttr(attrStr, 'href');
      const normalizedInner = innerRaw.replace(/\s*\n\s*/g, ' ').trim();
      const inner = renderTextEmphasis(restoreSafeInlineTags(escapeHtml(normalizedInner)));
      const sanitized = resolveSanitizedLink(rawHref);
      const idx = linkPlaceholders.length;
      if (!sanitized) {
        // 非法协议（如 javascript:）或非文档相对路径剥离 <a> 外壳，仅保留安全可读内部内容
        linkPlaceholders.push(inner);
      } else if (sanitized.kind === 'external') {
        linkPlaceholders.push(
          `<a href="${escapeHtml(sanitized.href)}" target="_blank" rel="noopener noreferrer">${inner}</a>`,
        );
      } else {
        linkPlaceholders.push(
          `<a href="${escapeHtml(sanitized.href)}" data-doc-link="${escapeHtml(sanitized.href)}" data-link-kind="${sanitized.kind}">${inner}</a>`,
        );
      }
      return `\u0000LINK${idx}\u0000`;
    });
  }

  work = work.replace(/\[([^\]]+)\]\(([^)\n]+)\)/g, (_m, label: string, rawUrl: string) => {
    const parsedUrl = parseMarkdownImageTarget(rawUrl);
    const sanitized = resolveSanitizedLink(parsedUrl);
    if (!sanitized) return escapeHtml(`${label} (${parsedUrl})`);
    const idx = linkPlaceholders.length;
    const inner = renderTextEmphasis(restoreSafeInlineTags(escapeHtml(label)));
    if (sanitized.kind === 'external') {
      linkPlaceholders.push(
        `<a href="${escapeHtml(sanitized.href)}" target="_blank" rel="noopener noreferrer">${inner}</a>`,
      );
    } else {
      linkPlaceholders.push(
        `<a href="${escapeHtml(sanitized.href)}" data-doc-link="${escapeHtml(sanitized.href)}" data-link-kind="${sanitized.kind}">${inner}</a>`,
      );
    }
    return `\u0000LINK${idx}\u0000`;
  });

  // 3. 转义剩余 HTML 防止 XSS
  work = escapeHtml(work);

  // 3.2 处理多行段落中的剩余换行符（HTML <p> 块按标准折叠为空格，常规 Markdown 段落转为 <br>）
  if (work.includes('\n')) {
    if (inlineOpts?.collapseNewlines) {
      work = work.replace(/\s*\n\s*/g, ' ').trim();
    } else {
      work = work.replace(/\n/g, '<br>');
    }
  }

  // 3.5 仅还原严格白名单内的无属性内联语义标签
  work = restoreSafeInlineTags(work);

  // 4. 自动识别裸 http(s) 链接（自动剥离尾部标点）
  work = work.replace(/(https?:\/\/[^\s<>"'\u0000]+)/g, (match) => {
    let url = match;
    let suffix = '';
    while (/[.,;:!?)]$/.test(url)) {
      suffix = url.slice(-1) + suffix;
      url = url.slice(0, -1);
    }
    const safe = sanitizeHref(url.replace(/&amp;/g, '&'));
    if (!safe) return match;
    const idx = linkPlaceholders.length;
    linkPlaceholders.push(
      `<a href="${escapeHtml(safe)}" target="_blank" rel="noopener noreferrer">${escapeHtml(safe)}</a>`,
    );
    return `\u0000LINK${idx}\u0000${suffix}`;
  });

  // 5. 行内强调、上下标与表情短码
  work = renderTextEmphasis(work);

  // 6. 依次恢复占位片段
  work = work.replace(/\u0000LINK(\d+)\u0000/g, (_m, idx) => linkPlaceholders[Number(idx)] ?? '');
  work = work.replace(/\u0000ESC(\d+)\u0000/g, (_m, idx) => escPlaceholders[Number(idx)] ?? '');
  work = work.replace(/\u0000FN(\d+)\u0000/g, (_m, idx) => fnPlaceholders[Number(idx)] ?? '');
  work = work.replace(/\u0000IMG(\d+)\u0000/g, (_m, idx) => imgPlaceholders[Number(idx)] ?? '');
  work = work.replace(/\u0000MATH(\d+)\u0000/g, (_m, idx) => mathPlaceholders[Number(idx)] ?? '');
  work = work.replace(/\u0000CODE(\d+)\u0000/g, (_m, idx) => codePlaceholders[Number(idx)] ?? '');

  return work;
}

/** 渲染行内强调、删除线、高亮、上下标与带边界校验的表情短码 */
function renderTextEmphasis(escaped: string): string {
  let s = escaped;
  s = s.replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/==([^=\n]+?)==/g, '<mark>$1</mark>');
  s = s.replace(/~~([^~\n]+?)~~/g, '<s>$1</s>');
  s = s.replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, '$1<em>$2</em>');
  // 上标 ^text^ 与单波浪下标 ~text~（支持内部含空格但首尾不为空白；下标额外跳过紧邻数字与跨句读标点的范围区间如 10~20ms，30~50ms）
  s = s.replace(/\^(?!\s)([^\^\n]+?)(?<!\s)\^/g, '<sup>$1</sup>');
  s = s.replace(/(^|[^~\d])~(?!\s)([^~\n，。；、,]+?)(?<!\s)~(?!~)/g, '$1<sub>$2</sub>');
  // 表情短码 :rocket:（使用零宽非单词边界断言，同时支持连续表情 :rocket::fire: 并防止误伤 foo:key:bar）
  s = s.replace(
    /(?<![A-Za-z0-9_]):([a-z0-9_+-]+):(?![A-Za-z0-9_])/gi,
    (full, code: string) => {
      const emoji = EMOJI_SHORTCODES[code.toLowerCase()];
      return emoji ? emoji : full;
    },
  );
  return s;
}

/** 拆分表格行单元格，正确处理反斜杠转义竖线 `\|` */
function parseTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '');
  const cells: string[] = [];
  let cur = '';
  for (let idx = 0; idx < trimmed.length; idx += 1) {
    if (trimmed[idx] === '\\' && trimmed[idx + 1] === '|') {
      cur += '|';
      idx += 1;
    } else if (trimmed[idx] === '|') {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += trimmed[idx];
    }
  }
  cells.push(cur.trim());
  return cells;
}

/** 判断指定行是否为合法 GFM 表格分隔行 */
function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|') || !trimmed.includes('-')) return false;
  const cells = parseTableRow(trimmed);
  return cells.length > 0 && cells.every((c) => /^:?\s*-+\s*:?$/.test(c));
}

/** 从 GFM 表格分隔行提取每列的对齐方式（left / center / right / null） */
export function parseTableAlignments(line: string): TableColumnAlign[] {
  const cells = parseTableRow(line.trim());
  return cells.map((cell) => {
    const c = cell.trim();
    const startsColon = c.startsWith(':');
    const endsColon = c.endsWith(':');
    if (startsColon && endsColon) return 'center';
    if (endsColon) return 'right';
    if (startsColon) return 'left';
    return null;
  });
}

function isHorizontalRuleLine(line: string): boolean {
  return /^\s*(?:---|___|\*\*\*)\s*$/.test(line);
}

interface ParsedListLine {
  kind: 'task' | 'bullet' | 'ordered';
  indent: number;
  body: string;
  checked?: boolean;
  start?: number;
}

function measureIndent(ws: string): number {
  let cols = 0;
  for (let idx = 0; idx < ws.length; idx += 1) {
    cols += ws[idx] === '\t' ? 2 : 1;
  }
  return cols;
}

function matchListLine(line: string): ParsedListLine | null {
  if (isHorizontalRuleLine(line)) return null;

  const taskMatch = line.match(/^(\s*)[-*]\s+\[([ xX])\](?:\s+(.*)|\s*)$/);
  if (taskMatch) {
    return {
      kind: 'task',
      indent: measureIndent(taskMatch[1]),
      checked: taskMatch[2].toLowerCase() === 'x',
      body: taskMatch[3] ?? '',
    };
  }

  const bulletMatch = line.match(/^(\s*)[-*]\s+(.*)$/);
  if (bulletMatch) {
    return {
      kind: 'bullet',
      indent: measureIndent(bulletMatch[1]),
      body: bulletMatch[2] ?? '',
    };
  }

  // 允许单独空列表项（如 "- " 或 "-"，兼容 trimEnd 后的列表尾项）
  const emptyBulletMatch = line.match(/^(\s*)[-*]\s*$/);
  if (emptyBulletMatch) {
    return {
      kind: 'bullet',
      indent: measureIndent(emptyBulletMatch[1]),
      body: '',
    };
  }

  const orderedMatch = line.match(/^(\s*)(\d+)\.(?:\s+(.*)|\s*)$/);
  if (orderedMatch) {
    return {
      kind: 'ordered',
      indent: measureIndent(orderedMatch[1]),
      start: Number(orderedMatch[2]) || 1,
      body: orderedMatch[3] ?? '',
    };
  }

  return null;
}

/** 递归解析无序/有序/任务列表块（支持任意层嵌套子列表与缩进子块） */
function parseListBlock(
  lines: string[],
  startIdx: number,
  opts: MarkdownRenderOptions | undefined,
  ctx: InlineRenderContext,
  headingState: { index: number },
  allHeadings: Array<{ id: string; level: number; text: string }>,
): { html: string; nextIdx: number } {
  const first = matchListLine(lines[startIdx])!;
  const baseIndent = first.indent;
  const listKind = first.kind;
  const items: string[] = [];
  let i = startIdx;

  while (i < lines.length) {
    const parsed = matchListLine(lines[i]);
    if (!parsed || parsed.indent !== baseIndent || parsed.kind !== listKind) {
      break;
    }
    i += 1;

    // 收集归属于当前列表项的嵌套子列表、空行多段续段与缩进子块（代码围栏/引用/段落）
    const nestedParts: string[] = [];
    while (i < lines.length) {
      // 跳过空行偷看后续是否仍归属于当前列表项（缩进续段或嵌套子列表）
      if (!lines[i].trim()) {
        let peek = i;
        while (peek < lines.length && !lines[peek].trim()) {
          peek += 1;
        }
        if (peek < lines.length) {
          const peekList = matchListLine(lines[peek]);
          if (peekList && peekList.indent > baseIndent) {
            i = peek;
            continue;
          }
          const peekIndent = lines[peek].match(/^([ \t]+)(\S.*)$/);
          if (peekIndent && measureIndent(peekIndent[1]) >= baseIndent + 2 && !peekList) {
            i = peek;
            continue;
          }
        }
        break;
      }

      const nextParsed = matchListLine(lines[i]);
      if (nextParsed && nextParsed.indent > baseIndent) {
        const nested = parseListBlock(lines, i, opts, ctx, headingState, allHeadings);
        nestedParts.push(nested.html);
        i = nested.nextIdx;
        continue;
      }
      // 收集缩进代码围栏、缩进引用块、缩进折叠块/公式块或多段续行段落
      const indentMatch = lines[i].match(/^([ \t]+)(\S.*)$/);
      if (indentMatch && measureIndent(indentMatch[1]) >= baseIndent + 2) {
        const subLines: string[] = [];
        const stripCols = baseIndent + 2;
        let subFence: CodeFenceState | null = null;
        let subDetailsDepth = 0;
        let subInMath = false;
        while (i < lines.length) {
          const curLine = lines[i];
          if (subFence) {
            const stripped = stripLeadingIndent(curLine, stripCols);
            subLines.push(stripped);
            if (isCodeFenceClose(stripped, subFence)) subFence = null;
            i += 1;
            continue;
          }
          if (!curLine.trim()) {
            // 位于缩进 <details> / $$ 内部时必须保留空行；否则前瞻判断空行后是否仍属当前列表项的缩进续段
            if (subDetailsDepth > 0 || subInMath) {
              subLines.push('');
              i += 1;
              continue;
            }
            let peek = i + 1;
            while (peek < lines.length && !lines[peek].trim()) {
              peek += 1;
            }
            if (peek < lines.length) {
              const nextIndentM = lines[peek].match(/^([ \t]+)/);
              const nextMaybeList = matchListLine(lines[peek]);
              if (nextIndentM && measureIndent(nextIndentM[1]) >= stripCols && !nextMaybeList) {
                subLines.push('');
                i += 1;
                continue;
              }
            }
            break;
          }
          const mSub = curLine.match(/^([ \t]+)/);
          if (!mSub || measureIndent(mSub[1]) < stripCols) break;
          const maybeList = matchListLine(curLine);
          if (maybeList && subDetailsDepth === 0 && !subInMath) break;
          const stripped = stripLeadingIndent(curLine, stripCols);
          const trimmedSub = stripped.trim();
          const fStart = matchCodeFenceStart(stripped);
          if (fStart) {
            subFence = fStart;
          } else if (trimmedSub === '$$') {
            subInMath = !subInMath;
          } else if (/^<details(?:\s+open)?\s*>$/i.test(trimmedSub)) {
            subDetailsDepth += 1;
          } else if (/^<\/details>$/i.test(trimmedSub) && subDetailsDepth > 0) {
            subDetailsDepth -= 1;
          }
          subLines.push(stripped);
          i += 1;
        }
        if (subLines.length > 0) {
          nestedParts.push(renderBlocksToHtml(subLines, opts, ctx, headingState, allHeadings, false));
          continue;
        }
      }
      // 列表项首段后紧跟空行 + 缩进续段（多段列表项或空行分隔的嵌套子块）
      if (!lines[i].trim()) {
        let peek = i + 1;
        while (peek < lines.length && !lines[peek].trim()) {
          peek += 1;
        }
        if (peek < lines.length) {
          const nextIndentM = lines[peek].match(/^([ \t]+)/);
          const nextMaybeList = matchListLine(lines[peek]);
          if (nextIndentM && measureIndent(nextIndentM[1]) >= baseIndent + 2 && !nextMaybeList) {
            i = peek;
            continue;
          }
        }
      }
      break;
    }

    const nestedHtml = nestedParts.join('');
    const pHtml = `<p>${renderInlineMarkdown(parsed.body, opts, ctx)}</p>`;
    if (listKind === 'task') {
      const checked = !!parsed.checked;
      items.push(
        `<li data-type="taskItem" data-checked="${checked ? 'true' : 'false'}"><label><input type="checkbox"${checked ? ' checked="checked"' : ''}><span></span></label><div>${pHtml}${nestedHtml}</div></li>`,
      );
    } else {
      items.push(`<li>${pHtml}${nestedHtml}</li>`);
    }

    // 支持松散同类型列表（空行后紧跟同缩进同类型列表项时保持在同一列表容器内）
    if (i < lines.length && !lines[i].trim()) {
      let peek = i;
      while (peek < lines.length && !lines[peek].trim()) {
        peek += 1;
      }
      if (peek < lines.length) {
        const afterBlank = matchListLine(lines[peek]);
        if (afterBlank && afterBlank.indent === baseIndent && afterBlank.kind === listKind) {
          i = peek;
        }
      }
    }
  }

  if (listKind === 'task') {
    return { html: `<ul data-type="taskList">${items.join('')}</ul>`, nextIdx: i };
  }
  if (listKind === 'bullet') {
    return { html: `<ul>${items.join('')}</ul>`, nextIdx: i };
  }
  const startAttr = first.start && first.start !== 1 ? ` start="${first.start}"` : '';
  return { html: `<ol${startAttr}>${items.join('')}</ol>`, nextIdx: i };
}

/** 剥离行首指定列宽的空格或制表符缩进 */
function stripLeadingIndent(line: string, targetCols: number): string {
  let cols = 0;
  let idx = 0;
  while (idx < line.length && cols < targetCols) {
    if (line[idx] === ' ') {
      cols += 1;
      idx += 1;
    } else if (line[idx] === '\t') {
      cols += 2;
      idx += 1;
    } else {
      break;
    }
  }
  return line.slice(idx);
}

/** 从文档正文行中剥离并收集顶层脚注定义 `[^id]: text`（严格跳过代码围栏） */
function extractFootnoteDefinitions(lines: string[]): {
  bodyLines: string[];
  footnotes: Map<string, FootnoteDef>;
} {
  const footnotes = new Map<string, FootnoteDef>();
  const bodyLines: string[] = [];
  let fence: CodeFenceState | null = null;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (fence) {
      bodyLines.push(line);
      if (isCodeFenceClose(line, fence)) fence = null;
      i += 1;
      continue;
    }
    const fStart = matchCodeFenceStart(line);
    if (fStart) {
      fence = fStart;
      bodyLines.push(line);
      i += 1;
      continue;
    }
    const fnMatch = line.match(/^\[\^([^\s\]]+)\]:[ \t]*(.*)$/);
    if (fnMatch) {
      const id = fnMatch[1];
      const parts: string[] = [fnMatch[2].trim()];
      i += 1;
      while (i < lines.length && /^(?: {2,}|\t)\S/.test(lines[i])) {
        parts.push(lines[i].trim());
        i += 1;
      }
      footnotes.set(id, { id, text: parts.filter(Boolean).join(' ') });
      continue;
    }
    bodyLines.push(line);
    i += 1;
  }

  return { bodyLines, footnotes };
}

/** 预扫描正文所有非空标题列表（含 Markdown `#` 标题与块级 HTML `<h1~h6>`），供文内 `[TOC]` 自动目录生成使用 */
function collectHeadingsForInlineToc(lines: string[]): Array<{ id: string; level: number; text: string }> {
  const headings: Array<{ id: string; level: number; text: string }> = [];
  let fence: CodeFenceState | null = null;
  let idx = 0;
  for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
    const line = lines[lineIdx];
    if (fence) {
      if (isCodeFenceClose(line, fence)) fence = null;
      continue;
    }
    const fStart = matchCodeFenceStart(line);
    if (fStart) {
      fence = fStart;
      continue;
    }
    const htmlHeading = matchHtmlBlockHeading(lines, lineIdx);
    if (htmlHeading) {
      if (htmlHeading.plainText) {
        headings.push({
          id: `doc-heading-${idx}`,
          level: htmlHeading.level,
          text: htmlHeading.plainText,
        });
        idx += 1;
      }
      lineIdx = htmlHeading.endIdx;
      continue;
    }
    const m = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (m) {
      const text = m[2]
        .replace(/`([^`]+)`/g, '$1')
        .replace(/\*\*([^*]+)\*\*/g, '$1')
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .trim();
      if (text) {
        headings.push({ id: `doc-heading-${idx}`, level: m[1].length, text });
        idx += 1;
      }
    }
  }
  return headings;
}

/** 判断引用块内部是否包含嵌套块级结构，以决定走递归块解析还是保持紧凑单段输出 */
function hasBlockSyntaxInLines(lines: string[]): boolean {
  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx];
    if (!line.trim()) return true;
    if (matchCodeFenceStart(line)) return true;
    if (/^(#{1,6})(?:\s+|$)/.test(line)) return true;
    if (/^>\s?/.test(line)) return true;
    if (matchListLine(line)) return true;
    if (isHorizontalRuleLine(line)) return true;
    if (line.includes('|') && idx + 1 < lines.length && isTableSeparatorLine(lines[idx + 1])) {
      return true;
    }
    if (/^\$\$/.test(line.trim())) return true;
  }
  return false;
}

/** 在块级 HTML 字符串首个开始标签上追加 `data-source-line` 属性（用于分屏源码⇄渲染块航线联动） */
function attachSourceLineAttr(html: string, lineNum: number): string {
  return html.replace(/^<([a-zA-Z][a-zA-Z0-9-]*)\b/, `<$1 data-source-line="${lineNum}"`);
}

/** 构造块级标签的安全对齐属性片段 */
function buildBlockAlignAttrs(align: ImageAlign | ''): string {
  if (!align) return '';
  return ` data-align="${align}" style="text-align:${align}"`;
}

/** 判断 HTML `<p>` 块内部是否仅包含唯一一张图片，以便在所见即所得编辑器中同步继承容器对齐 */
function isSingleImageOnlyFragment(innerRaw: string): boolean {
  const trimmed = innerRaw.trim();
  if (!trimmed) return false;
  if (matchStandaloneMarkdownImage(trimmed)) return true;
  if (/^<img\b[\s\S]*?\/?>$/i.test(trimmed)) {
    const count = (trimmed.match(/<img\b/gi) || []).length;
    return count === 1 && !/<\/?[a-zA-Z]/i.test(trimmed.replace(/^<img\b[\s\S]*?\/?>$/i, ''));
  }
  return false;
}

/** 识别从 `startIdx` 起算的块级 HTML 注释 `<!-- ... -->` 闭合行下标 */
function matchHtmlCommentBlockEnd(lines: string[], startIdx: number): number {
  const first = lines[startIdx].trim();
  if (!first.startsWith('<!--')) return -1;
  for (let j = startIdx; j < lines.length; j += 1) {
    const cur = lines[j];
    const closePos = cur.indexOf('-->');
    if (closePos >= 0) {
      const trailing = cur.slice(closePos + 3).trim();
      return trailing.length === 0 ? j : -1;
    }
  }
  return -1;
}

/** 识别从 `startIdx` 起算的独立单张 HTML `<img>` 或 `<picture>` 块 */
function matchStandaloneHtmlImageBlock(
  lines: string[],
  startIdx: number,
): { attrStr: string; endIdx: number } | null {
  const firstTrim = lines[startIdx].trim();
  if (/^<img\b/i.test(firstTrim)) {
    const chunks: string[] = [];
    const maxEnd = Math.min(lines.length - 1, startIdx + 12);
    for (let j = startIdx; j <= maxEnd; j += 1) {
      if (j > startIdx && (!lines[j].trim() || matchCodeFenceStart(lines[j]))) break;
      chunks.push(lines[j]);
      const joined = chunks.join(' ').trim();
      const m = joined.match(/^<img\b([\s\S]*?)\/?>$/i);
      if (m && (joined.match(/<img\b/gi) || []).length === 1) {
        return { attrStr: m[1], endIdx: j };
      }
      if (joined.includes('>')) break;
    }
    return null;
  }
  if (/^<picture\b/i.test(firstTrim)) {
    const chunks: string[] = [];
    const maxEnd = Math.min(lines.length - 1, startIdx + 20);
    for (let j = startIdx; j <= maxEnd; j += 1) {
      if (j > startIdx && matchCodeFenceStart(lines[j])) break;
      chunks.push(lines[j]);
      const joined = chunks.join(' ').trim();
      const m = joined.match(/^<picture\b[^>]*>([\s\S]*?)<\/picture>$/i);
      if (m) {
        const imgHit = m[1].match(/<img\b([\s\S]*?)\/?>/i);
        if (imgHit) return { attrStr: imgHit[1], endIdx: j };
        return null;
      }
    }
  }
  return null;
}

/** 识别从 `startIdx` 起算的块级 HTML `<p ...>...</p>` 段落 */
function matchHtmlParagraphBlock(
  lines: string[],
  startIdx: number,
): { align: ImageAlign | ''; innerRaw: string; endIdx: number } | null {
  const openMatch = lines[startIdx].match(/^[ ]{0,3}<p((?:\s[^>]*)?)>(.*)$/i);
  if (!openMatch) return null;
  const align = parseSafeHtmlAlign(openMatch[1] || '');
  const sameLineClose = openMatch[2].match(/^([\s\S]*?)<\/p>\s*$/i);
  if (sameLineClose && !/<p(?:\s|>)/i.test(sameLineClose[1])) {
    return { align, innerRaw: sameLineClose[1], endIdx: startIdx };
  }
  const chunks: string[] = [openMatch[2]];
  for (let j = startIdx + 1; j < lines.length; j += 1) {
    const cur = lines[j];
    if (matchCodeFenceStart(cur) || /^[ ]{0,3}<p(?:\s|>)/i.test(cur)) {
      return null;
    }
    const closeHit = cur.match(/^([\s\S]*?)<\/p>\s*$/i);
    if (closeHit) {
      chunks.push(closeHit[1]);
      return { align, innerRaw: chunks.join('\n'), endIdx: j };
    }
    chunks.push(cur);
  }
  return null;
}

/** 识别从 `startIdx` 起算的块级 HTML `<div>...</div>` 或 `<center>...</center>` 容器 */
function matchHtmlContainerBlock(
  lines: string[],
  startIdx: number,
): { align: ImageAlign | ''; bodyLines: string[]; endIdx: number } | null {
  const singleMatch = lines[startIdx].match(
    /^[ ]{0,3}<(div|center)((?:\s[^>]*)?)>([\s\S]*?)<\/\1>\s*$/i,
  );
  if (singleMatch) {
    const tag = singleMatch[1].toLowerCase();
    const inner = singleMatch[3];
    const openRe = new RegExp(`<${tag}(?:\\s|>)`, 'i');
    if (!openRe.test(inner)) {
      let align = parseSafeHtmlAlign(singleMatch[2] || '');
      if (tag === 'center') align = 'center';
      return { align, bodyLines: [inner], endIdx: startIdx };
    }
  }

  const openOnly = lines[startIdx].match(/^[ ]{0,3}<(div|center)((?:\s[^>]*)?)>\s*$/i);
  if (!openOnly) return null;
  const tag = openOnly[1].toLowerCase();
  let align = parseSafeHtmlAlign(openOnly[2] || '');
  if (tag === 'center') align = 'center';

  const openLineRe = new RegExp(`^[ ]{0,3}<${tag}(?:\\s[^>]*)?>\\s*$`, 'i');
  const closeLineRe = new RegExp(`^[ ]{0,3}<\\/${tag}>\\s*$`, 'i');
  let depth = 1;
  let innerFence: CodeFenceState | null = null;
  for (let j = startIdx + 1; j < lines.length; j += 1) {
    const cur = lines[j];
    if (innerFence) {
      if (isCodeFenceClose(cur, innerFence)) innerFence = null;
      continue;
    }
    const f = matchCodeFenceStart(cur);
    if (f) {
      innerFence = f;
      continue;
    }
    if (openLineRe.test(cur)) {
      depth += 1;
    } else if (closeLineRe.test(cur)) {
      depth -= 1;
      if (depth === 0) {
        return { align, bodyLines: lines.slice(startIdx + 1, j), endIdx: j };
      }
    }
  }
  return null;
}

/** 判断指定行是否触发普通 Markdown 段落终止（即新块级语法的起始行） */
function isParagraphStopAt(lines: string[], idx: number): boolean {
  const cur = lines[idx];
  const trimmed = cur.trim();
  if (!trimmed) return true;
  if (matchCodeFenceStart(cur)) return true;
  if (trimmed === '$$' || /^\$\$(.+)\$\$$/.test(trimmed)) return true;
  if (/^[ ]{0,3}<details(?:\s+open(?:=["']?open["']?)?)?\s*>/i.test(cur)) return true;
  if (/^\[toc\]$/i.test(trimmed)) return true;
  if (/^(#{1,6})(?:\s+|$)/.test(cur)) return true;
  if (/^>\s?/.test(cur)) return true;
  if (matchListLine(cur)) return true;
  if (isHorizontalRuleLine(cur) || /^[ ]{0,3}<hr\s*\/?>\s*$/i.test(cur)) return true;
  if (cur.includes('|') && idx + 1 < lines.length && isTableSeparatorLine(lines[idx + 1])) {
    return true;
  }
  if (matchStandaloneMarkdownImage(cur)) return true;
  if (matchHtmlCommentBlockEnd(lines, idx) >= idx) return true;
  if (matchStandaloneHtmlImageBlock(lines, idx)) return true;
  if (matchHtmlBlockHeading(lines, idx)) return true;
  if (matchHtmlParagraphBlock(lines, idx)) return true;
  if (matchHtmlContainerBlock(lines, idx)) return true;
  return false;
}

/**
 * 递归块级解析核心：将归一化后的 Markdown 行数组转为 TipTap 兼容且 XSS 安全的 HTML。
 */
function renderBlocksToHtml(
  lines: string[],
  opts: MarkdownRenderOptions | undefined,
  ctx: InlineRenderContext,
  headingState: { index: number },
  allHeadings: Array<{ id: string; level: number; text: string }>,
  isTopLevel = true,
  lineOffset = 0,
): string {
  const out: string[] = [];
  const emitSourceLine = isTopLevel && Boolean(opts?.includeSourceLines);
  /** 推入顶层或嵌套块 HTML，按需为顶层块标记源码起始行号 */
  const pushBlock = (html: string, startIdx: number) => {
    out.push(emitSourceLine ? attachSourceLineAttr(html, lineOffset + startIdx + 1) : html);
  };
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // 空行分隔
    if (!line.trim()) {
      i += 1;
      continue;
    }

    const blockStart = i;

    // 围栏代码块（``` 或 ~~~，兼容可选外部语法高亮器）
    const fenceStart = matchCodeFenceStart(line);
    if (fenceStart) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !isCodeFenceClose(lines[i], fenceStart)) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      const rawCode = codeLines.join('\n');
      const cls = fenceStart.lang ? ` class="language-${escapeHtml(fenceStart.lang)}"` : '';
      const renderedCode = opts?.highlightCode
        ? opts.highlightCode(rawCode, fenceStart.lang)
        : escapeHtml(rawCode);
      // 逐逻辑行包裹 `.ap-code-line`，折行时实现续行悬挂缩进（2ch）并保持跨行语法高亮闭合
      const wrappedCode = wrapCodeHtmlIntoLines(renderedCode);
      pushBlock(`<pre><code${cls}>${wrappedCode}</code></pre>`, blockStart);
      continue;
    }

    // 块级数学公式（单行 $$...$$ 或多行 $$\n...\n$$）
    const trimmed = line.trim();
    const singleMathMatch = trimmed.match(/^\$\$(.+)\$\$$/);
    if (singleMathMatch && singleMathMatch[1].trim()) {
      const latex = singleMathMatch[1].trim();
      pushBlock(
        `<div data-type="mathBlock" data-latex="${escapeHtml(latex)}" class="ap-math-block"><code>${escapeHtml(latex)}</code></div>`,
        blockStart,
      );
      i += 1;
      continue;
    }
    if (trimmed === '$$') {
      const mathLines: string[] = [];
      let closeIdx = -1;
      for (let j = i + 1; j < lines.length; j += 1) {
        if (lines[j].trim() === '$$') {
          closeIdx = j;
          break;
        }
        mathLines.push(lines[j]);
      }
      if (closeIdx > i) {
        const latex = mathLines.join('\n').trim();
        pushBlock(
          `<div data-type="mathBlock" data-latex="${escapeHtml(latex)}" class="ap-math-block"><code>${escapeHtml(latex)}</code></div>`,
          blockStart,
        );
        i = closeIdx + 1;
        continue;
      }
    }

    // 可折叠详情块 <details> ... </details>（兼容 open / open="open" 及同行 <summary>）
    const detailsOpenMatch = line.match(
      /^[ ]{0,3}<details(?:\s+open(?:=["']?open["']?)?)?\s*>(?:\s*<summary>([\s\S]*?)<\/summary>)?\s*$/i,
    );
    if (detailsOpenMatch) {
      let depth = 1;
      let closeIdx = -1;
      let innerFence: CodeFenceState | null = null;
      for (let j = i + 1; j < lines.length; j += 1) {
        if (innerFence) {
          if (isCodeFenceClose(lines[j], innerFence)) innerFence = null;
          continue;
        }
        const f = matchCodeFenceStart(lines[j]);
        if (f) {
          innerFence = f;
          continue;
        }
        if (
          /^[ ]{0,3}<details(?:\s+open(?:=["']?open["']?)?)?\s*>(?:\s*<summary>[\s\S]*?<\/summary>)?\s*$/i.test(
            lines[j],
          )
        ) {
          depth += 1;
        } else if (/^[ ]{0,3}<\/details>\s*$/i.test(lines[j])) {
          depth -= 1;
          if (depth === 0) {
            closeIdx = j;
            break;
          }
        }
      }
      if (closeIdx > i) {
        const isOpen = /\bopen\b/i.test(line);
        const bodySlice = lines.slice(i + 1, closeIdx);
        let summary = (detailsOpenMatch[1] || '').trim();
        const contentLines: string[] = [];
        let foundSummary = summary.length > 0;
        for (const bl of bodySlice) {
          if (!foundSummary) {
            const sumMatch = bl.trim().match(/^<summary>([\s\S]*?)<\/summary>$/i);
            if (sumMatch) {
              summary = sumMatch[1].trim();
              foundSummary = true;
              continue;
            }
          }
          contentLines.push(bl);
        }
        const innerHtml =
          renderBlocksToHtml(contentLines, opts, ctx, headingState, allHeadings, false) || '<p></p>';
        const openAttr = isOpen ? ' open="open"' : '';
        pushBlock(
          `<details data-type="detailsBlock" data-summary="${escapeHtml(summary)}"${openAttr} class="ap-details-block"><summary>${renderInlineMarkdown(summary || 'Details', opts, ctx)}</summary><div data-type="detailsContent">${innerHtml}</div></details>`,
          blockStart,
        );
        i = closeIdx + 1;
        continue;
      }
    }

    // 文内目录占位符 [TOC]（自动按全文最高标题层级 0 基准归一化缩进 0..4 级，与大纲/编辑态完全一致）
    if (/^\[toc\]$/i.test(trimmed)) {
      const minHeadingLevel =
        allHeadings.length > 0 ? Math.min(...allHeadings.map((h) => h.level)) : 1;
      const tocLinks = allHeadings
        .map((h) => {
          const normLevel = Math.min(5, Math.max(1, h.level - minHeadingLevel + 1));
          return `<li class="ap-inline-toc-item ap-inline-toc-l${normLevel}"><a href="#${h.id}" data-doc-link="#${h.id}" data-link-kind="anchor">${escapeHtml(h.text)}</a></li>`;
        })
        .join('');
      const tocTitleLabel = opts?.lang === 'zh' ? '文内目录' : 'Table of Contents';
      pushBlock(
        `<nav data-type="inlineToc" class="ap-inline-toc"><div class="ap-inline-toc-title">${tocTitleLabel}</div><ul>${tocLinks}</ul></nav>`,
        blockStart,
      );
      i += 1;
      continue;
    }

    // 水平分割线（Markdown `---` / `***` / `___` 或独立 HTML `<hr>`）
    if (isHorizontalRuleLine(line) || /^[ ]{0,3}<hr\s*\/?>\s*$/i.test(line)) {
      pushBlock('<hr>', blockStart);
      i += 1;
      continue;
    }

    // 块级 HTML 注释 <!-- ... -->（静默跳过，不在阅读/预览正文中裸露注释源码）
    const commentEnd = matchHtmlCommentBlockEnd(lines, i);
    if (commentEnd >= i) {
      i = commentEnd + 1;
      continue;
    }

    // GFM 表格（支持列对齐元数据存于外层 .tableWrapper[data-col-align]，100% 保持 <table><thead> 精确兼容）
    if (
      line.includes('|') &&
      i + 1 < lines.length &&
      isTableSeparatorLine(lines[i + 1])
    ) {
      const headers = parseTableRow(line);
      const alignments = parseTableAlignments(lines[i + 1]);
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length && lines[i].trim() !== '' && lines[i].includes('|')) {
        bodyRows.push(parseTableRow(lines[i]));
        i += 1;
      }
      const thHtml = headers
        .map((cell) => `<th><p>${renderInlineMarkdown(cell, opts, ctx)}</p></th>`)
        .join('');
      const trsHtml = bodyRows
        .map((row) => {
          const cells = headers.map((_, colIdx) => {
            const val = row[colIdx] ?? '';
            return `<td><p>${renderInlineMarkdown(val, opts, ctx)}</p></td>`;
          });
          return `<tr>${cells.join('')}</tr>`;
        })
        .join('');
      const hasCustomAlign = alignments.some((a) => a !== null);
      const alignAttr = hasCustomAlign
        ? ` data-col-align="${alignments.map((a) => a || '').join(',')}"`
        : '';
      pushBlock(
        `<div class="tableWrapper"${alignAttr}><table><thead><tr>${thHtml}</tr></thead><tbody>${trsHtml}</tbody></table></div>`,
        blockStart,
      );
      continue;
    }

    // 独立图片行 ![alt](src){width=... align=...}（支持成对圆括号路径，阅读/导出态按需渲染可见底部图注）
    const imgOnlyMatch = matchStandaloneMarkdownImage(line);
    if (imgOnlyMatch) {
      const spec = parseMarkdownImageSpec(imgOnlyMatch.rawTarget, imgOnlyMatch.rawAttrs);
      const safe = sanitizeImageSrc(spec.src);
      if (safe) {
        const resolved = opts?.resolveImageSrc ? opts.resolveImageSrc(safe) : safe;
        pushBlock(
          buildImageTagHtml(resolved, safe, imgOnlyMatch.alt, spec, Boolean(opts?.renderImageCaptions)),
          blockStart,
        );
        i += 1;
        continue;
      }
    }

    // 独立单张 HTML <img> 或 <picture> 块（兼容 Typora 缩放图片与跨行属性写法）
    const htmlImgBlock = matchStandaloneHtmlImageBlock(lines, i);
    if (htmlImgBlock) {
      const parsed = parseSafeHtmlImgTag(htmlImgBlock.attrStr);
      const safe = parsed ? sanitizeImageSrc(parsed.src) : null;
      if (parsed && safe) {
        const resolved = opts?.resolveImageSrc ? opts.resolveImageSrc(safe) : safe;
        pushBlock(
          buildImageTagHtml(resolved, safe, parsed.alt, parsed.spec, Boolean(opts?.renderImageCaptions)),
          blockStart,
        );
        i = htmlImgBlock.endIdx + 1;
        continue;
      }
    }

    // 块级 HTML 标题 <h1~h6 align="...">...</h1~h6>（与 extractToc 严格共享 doc-heading-N 递增序列）
    const htmlHeading = matchHtmlBlockHeading(lines, i);
    if (htmlHeading) {
      let idAttr = '';
      if (isTopLevel && opts?.addHeadingIds && htmlHeading.plainText.length > 0) {
        idAttr = ` id="doc-heading-${headingState.index}"`;
        headingState.index += 1;
      }
      const alignAttr = buildBlockAlignAttrs(htmlHeading.align);
      const innerHtml = renderInlineMarkdown(htmlHeading.innerRaw, opts, ctx, {
        collapseNewlines: true,
      });
      pushBlock(`<h${htmlHeading.level}${idAttr}${alignAttr}>${innerHtml}</h${htmlHeading.level}>`, blockStart);
      i = htmlHeading.endIdx + 1;
      continue;
    }

    // 块级 HTML 段落 <p align="...">...</p>（内部换行按 HTML 规范折叠为空格，支持多徽章横向居中与单图对齐继承）
    const htmlPara = matchHtmlParagraphBlock(lines, i);
    if (htmlPara) {
      const alignAttr = buildBlockAlignAttrs(htmlPara.align);
      const inheritedAlign =
        htmlPara.align && isSingleImageOnlyFragment(htmlPara.innerRaw) ? htmlPara.align : '';
      const innerHtml = renderInlineMarkdown(htmlPara.innerRaw, opts, ctx, {
        collapseNewlines: true,
        inheritedAlign,
      });
      pushBlock(`<p${alignAttr}>${innerHtml}</p>`, blockStart);
      i = htmlPara.endIdx + 1;
      continue;
    }

    // 块级 HTML 容器 <div align="...">...</div> 与 <center>...</center>
    const htmlContainer = matchHtmlContainerBlock(lines, i);
    if (htmlContainer) {
      const alignAttr = buildBlockAlignAttrs(htmlContainer.align);
      const innerHtml = renderBlocksToHtml(
        htmlContainer.bodyLines,
        opts,
        ctx,
        headingState,
        allHeadings,
        isTopLevel,
        lineOffset + i + 1,
      );
      pushBlock(`<div${alignAttr}>${innerHtml}</div>`, blockStart);
      i = htmlContainer.endIdx + 1;
      continue;
    }

    // 标题 (# ~ ######；仅非空标题分配并递增 doc-heading-N，与 extractToc 严格 1:1 对齐)
    const headingMatch = line.match(/^(#{1,6})(?:\s+(.*))?$/);
    if (headingMatch && (headingMatch[2] !== undefined || line.trim() === headingMatch[1])) {
      const level = headingMatch[1].length;
      const headingRaw = (headingMatch[2] ?? '').replace(/\s+#+\s*$/, '').trim();
      const headingPlain = headingRaw
        .replace(/`([^`]+)`/g, '$1')
        .replace(/\*\*([^*]+)\*\*/g, '$1')
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .trim();
      let idAttr = '';
      if (isTopLevel && opts?.addHeadingIds && headingPlain.length > 0) {
        idAttr = ` id="doc-heading-${headingState.index}"`;
        headingState.index += 1;
      }
      pushBlock(`<h${level}${idAttr}>${renderInlineMarkdown(headingRaw, opts, ctx)}</h${level}>`, blockStart);
      i += 1;
      continue;
    }

    // 引用块与五类高亮提示块（> [!NOTE] / [!TIP] / [!IMPORTANT] / [!WARNING] / [!CAUTION]）
    if (/^>\s?/.test(line)) {
      const qLines: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        qLines.push(lines[i].replace(/^>\s?/, ''));
        i += 1;
      }
      const calloutMatch = (qLines[0] || '').trim().match(
        /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:\s+(.*))?$/i,
      );
      if (calloutMatch) {
        const cType = calloutMatch[1].toLowerCase() as CalloutType;
        const customTitle = (calloutMatch[2] || '').trim();
        const bodyLines = qLines.slice(1);
        const bodyHtml =
          renderBlocksToHtml(bodyLines, opts, ctx, headingState, allHeadings, false) || '<p></p>';
        const defaultTitle =
          opts?.lang === 'zh' ? CALLOUT_LABELS_ZH[cType] : CALLOUT_LABELS_DEFAULT[cType];
        const displayTitle = customTitle || defaultTitle;
        pushBlock(
          `<div data-type="callout" data-callout-type="${cType}" data-callout-title="${escapeHtml(customTitle)}" class="ap-callout ap-callout-${cType}"><div class="ap-callout-header" contenteditable="false">${CALLOUT_ICONS_SVG[cType]}<span class="ap-callout-label">${escapeHtml(displayTitle)}</span></div><div class="ap-callout-body">${bodyHtml}</div></div>`,
          blockStart,
        );
        continue;
      }
      if (hasBlockSyntaxInLines(qLines)) {
        const innerHtml = renderBlocksToHtml(qLines, opts, ctx, headingState, allHeadings, false);
        pushBlock(`<blockquote>${innerHtml}</blockquote>`, blockStart);
      } else {
        pushBlock(
          `<blockquote><p>${qLines.map((l) => renderInlineMarkdown(l, opts, ctx)).join('<br>')}</p></blockquote>`,
          blockStart,
        );
      }
      continue;
    }

    // 任务 / 无序 / 有序列表（支持空项、自定义起始序号、嵌套子列表与缩进子块）
    if (matchListLine(line)) {
      const parsedList = parseListBlock(lines, i, opts, ctx, headingState, allHeadings);
      pushBlock(parsedList.html, blockStart);
      i = parsedList.nextIdx;
      continue;
    }

    // 普通段落（聚合连续普通文本行直到空行或下一个块级语法，统一行内解析以兼容跨行 <img / <a 标签）
    const startIdx = i;
    const rawParaLines: string[] = [];
    while (i < lines.length && !isParagraphStopAt(lines, i)) {
      rawParaLines.push(lines[i]);
      i += 1;
    }
    // 严格进展守卫：若未匹配任何块级规则且段落未消费任何行，强制按普通文本消费当前行防止死循环
    if (i === startIdx) {
      rawParaLines.push(lines[i]);
      i += 1;
    }
    pushBlock(`<p>${renderInlineMarkdown(rawParaLines.join('\n'), opts, ctx)}</p>`, blockStart);
  }

  return out.join('');
}

/**
 * 判断剪贴板粘贴的纯文本是否包含值得转换的 Markdown 块级/行内结构。
 */
export function looksLikeMarkdown(raw: string): boolean {
  const s = (raw || '').replace(/\r\n?/g, '\n');
  if (!s.trim()) return false;
  const lines = s.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^#{1,6}\s+\S/.test(line)) return true;
    if (matchCodeFenceStart(line)) return true;
    if (/^\s*[-*]\s+\[[ xX]\]\s+/.test(line)) return true;
    if (/^\s*[-*]\s+\S/.test(line) && lines.length > 1) return true;
    if (/^\s*\d+\.\s+\S/.test(line) && lines.length > 1) return true;
    if (/^>\s+\S/.test(line)) return true;
    if (/^\s*(?:---|___|\*\*\*)\s*$/.test(line)) return true;
    if (line.trim() === '$$' || /^\$\$(.+)\$\$$/.test(line.trim())) return true;
    if (/^[ ]{0,3}<details(?:\s+open)?\s*>\s*$/i.test(line)) return true;
    if (/^[ ]{0,3}<(?:p|div|center|h[1-6])\b[^>]*>/i.test(line)) return true;
    if (line.includes('|') && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1])) {
      return true;
    }
  }
  if (extractMarkdownImageTargets(s).length > 0) return true;
  if (/\[[^\]]+\]\((?:https?:\/\/|\.\.?\/|#)[^)\s]+\)/.test(s)) return true;
  if (/\[[^\]]+\]\([^)\s]+\.(?:md|markdown|pdf)(?:#[^)\s]*)?\)/i.test(s)) return true;
  if (/\*\*[^*\n]+?\*\*/.test(s)) return true;
  return false;
}

/**
 * 将纯文本或完整 Markdown 字符串转换为 TipTap 兼容、XSS 安全的 HTML。
 */
export function markdownToHtml(md: string, opts?: MarkdownRenderOptions): string {
  const normalized = (md || '').replace(/\r\n?/g, '\n');
  if (!normalized.trim()) return '';

  const outParts: string[] = [];
  let workingBody = normalized;

  // 1. 提取文档顶部 YAML 前置元数据并计算正文起始行偏移
  let bodyLineOffset = 0;
  const fm = extractFrontmatter(normalized);
  if (fm) {
    const pills = fm.entries
      .map(
        (entry) =>
          `<span class="ap-fm-pill"><span class="ap-fm-key">${escapeHtml(entry.key)}</span><span class="ap-fm-val">${escapeHtml(entry.value)}</span></span>`,
      )
      .join('');
    const fmLineAttr = opts?.includeSourceLines ? ' data-source-line="1"' : '';
    outParts.push(
      `<div${fmLineAttr} data-type="frontmatter" data-raw="${escapeHtml(fm.raw)}" class="ap-frontmatter-card"><div class="ap-fm-list">${pills}</div></div>`,
    );
    const totalLines = normalized.split('\n').length;
    const remainLines = fm.body.split('\n').length;
    bodyLineOffset = Math.max(0, totalLines - remainLines);
    workingBody = fm.body;
  }

  // 2. 抽离脚注定义并预扫描章节标题
  const rawLines = workingBody.split('\n');
  const { bodyLines, footnotes } = extractFootnoteDefinitions(rawLines);
  const allHeadings = collectHeadingsForInlineToc(bodyLines);
  const ctx: InlineRenderContext = {
    footnotes,
    footnoteOrder: [],
    footnoteRefCounts: new Map<string, number>(),
  };
  const headingState = { index: 0 };

  // 3. 递归渲染正文全部块级元素
  const bodyHtml = renderBlocksToHtml(
    bodyLines,
    opts,
    ctx,
    headingState,
    allHeadings,
    true,
    bodyLineOffset,
  );
  if (bodyHtml) {
    outParts.push(bodyHtml);
  }

  // 4. 在文末汇总渲染被引用的脚注定义（以及未在正文引用但已定义的脚注，保证零丢失）
  if (footnotes.size > 0) {
    const orderedIds = [...ctx.footnoteOrder];
    for (const id of footnotes.keys()) {
      if (!orderedIds.includes(id)) {
        orderedIds.push(id);
      }
    }
    const defsPayload: FootnoteDef[] = orderedIds
      .map((id) => footnotes.get(id))
      .filter((d): d is FootnoteDef => !!d);
    const itemsHtml = defsPayload
      .map(
        (def) =>
          `<li id="fn-${escapeHtml(def.id)}" data-fn-id="${escapeHtml(def.id)}"><p>${renderInlineMarkdown(def.text, opts)} <a href="#fnref-${escapeHtml(def.id)}" class="ap-fn-back" data-doc-link="#fnref-${escapeHtml(def.id)}" data-link-kind="anchor">↩</a></p></li>`,
      )
      .join('');
    outParts.push(
      `<section class="ap-footnotes" data-type="footnotes" data-defs="${escapeHtml(JSON.stringify(defsPayload))}"><hr><ol>${itemsHtml}</ol></section>`,
    );
  }

  return outParts.join('');
}

/** 将 TipTap 图片节点确定性地序列化为便携 Markdown 图片语法（无扩展属性时输出最简形式） */
function serializeImageNode(node: RichTextNode): string {
  const mdSrc = typeof node.attrs?.mdSrc === 'string' ? node.attrs.mdSrc.trim() : '';
  const src = mdSrc || (typeof node.attrs?.src === 'string' ? node.attrs.src.trim() : '');
  const alt = typeof node.attrs?.alt === 'string' ? node.attrs.alt : '';
  const title = typeof node.attrs?.title === 'string' ? node.attrs.title.trim() : '';
  const width = typeof node.attrs?.width === 'string' ? node.attrs.width.trim() : '';
  const align = typeof node.attrs?.align === 'string' ? node.attrs.align.trim() : '';
  if (!src) return '';
  // 含空白字符的路径按 CommonMark 尖括号语法包裹，确保往返解析无损
  const formattedSrc = /\s/.test(src) ? `<${src}>` : src;
  const escapedTitle = title ? ` "${title.replace(/"/g, '\\"')}"` : '';
  const extraParts: string[] = [];
  if (width) extraParts.push(`width=${width}`);
  if (align === 'left' || align === 'center' || align === 'right') {
    extraParts.push(`align=${align}`);
  }
  const attrSuffix = extraParts.length > 0 ? `{${extraParts.join(' ')}}` : '';
  return `![${alt}](${formattedSrc}${escapedTitle})${attrSuffix}`;
}

/** 对纯文本中会被 Markdown 行内语法误解析的定界符执行最小反斜杠转义，保障反斜杠转义文本往返无损 */
function escapePlainInlineMarkdown(raw: string): string {
  if (!raw) return '';
  let s = raw;
  // 1. 先转义后跟 ASCII 标点的字面反斜杠，以及所有字面反引号
  s = s.replace(/\\(?=[\\`*_{}[\]()#+\-.!~^=$|:])/g, '\\\\');
  s = s.replace(/`/g, '\\`');
  // 2. 仅对实际构成语法结构的成对定界符或链接/图片/脚注结构转义，保持普通文本明文可读
  s = s.replace(/!\[([^\]]*)\]\(([^)\n]+)\)/g, '\\![$1]($2)');
  s = s.replace(/\[([^\]]+)\]\(([^)\n]+)\)/g, '\\[$1]($2)');
  s = s.replace(/\[\^([^\s\]]+)\]/g, '\\[^$1]');
  s = s.replace(/(?<!\\)\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\d)/g, '\\$$1\\$');
  s = s.replace(/\*\*([^*\n]+?)\*\*/g, '\\**$1\\**');
  s = s.replace(/(^|[^*\\])\*([^*\n]+?)\*(?!\*)/g, '$1\\*$2\\*');
  s = s.replace(/==([^=\n]+?)==/g, '\\==$1\\==');
  s = s.replace(/~~([^~\n]+?)~~/g, '\\~~$1\\~~');
  s = s.replace(/\^(?!\s)([^\^\n]+?)(?<!\s)\^/g, '\\^$1\\^');
  s = s.replace(/(^|[^~\d\\])~(?!\s)([^~\n，。；、,]+?)(?<!\s)~(?!~)/g, '$1\\~$2\\~');
  return s;
}

/** 用单字符对称包裹上下标时将首尾空白移出定界符外侧，避免序列化出 ^ 2 ^ 下次打开退化为纯文本 */
function wrapTrimmedMarker(text: string, marker: '^' | '~'): string {
  const m = text.match(/^(\s*)([\s\S]*?)(\s*)$/);
  if (!m || !m[2]) return text;
  return `${m[1]}${marker}${m[2]}${marker}${m[3]}`;
}

/** 序列化 TipTap 行内节点列表为标准 Markdown */
function serializeInlineNodes(nodes: RichTextNode[] | undefined): string {
  if (!nodes || nodes.length === 0) return '';
  return nodes
    .map((node) => {
      if (node.type === 'hardBreak') return '\n';
      if (node.type === 'image') return serializeImageNode(node);
      if (node.type === 'mathInline') {
        const latex = typeof node.attrs?.latex === 'string' ? node.attrs.latex.trim() : '';
        return latex ? `$${latex}$` : '';
      }
      if (node.type === 'footnoteRef') {
        const fnId = typeof node.attrs?.fnId === 'string' ? node.attrs.fnId.trim() : '';
        return fnId ? `[^${fnId}]` : '';
      }
      if (node.type !== 'text') return serializeInlineNodes(node.content);
      const rawText = node.text ?? '';
      const marks = node.marks ?? [];
      const hasCode = marks.some((m) => m.type === 'code');
      const linkMark = marks.find((m) => m.type === 'link');
      const href = typeof linkMark?.attrs?.href === 'string' ? linkMark.attrs.href.trim() : '';

      let text: string;
      if (hasCode) {
        text = serializeInlineCode(rawText);
      } else {
        // 若为裸 URL 自身链接，保持原始链接文本不转义，其余普通文本转义语法冲突符号
        const isBareSelfLink = Boolean(href && rawText === href && /^https?:\/\//i.test(href));
        text = isBareSelfLink ? rawText : escapePlainInlineMarkdown(rawText);
        for (const m of marks) {
          if (m.type === 'bold') text = `**${text}**`;
          else if (m.type === 'italic') text = `*${text}*`;
          else if (m.type === 'strike') text = `~~${text}~~`;
          else if (m.type === 'highlight') text = `==${text}==`;
          else if (m.type === 'underline') text = `<u>${text}</u>`;
          else if (m.type === 'superscript') text = wrapTrimmedMarker(text, '^');
          else if (m.type === 'subscript') text = wrapTrimmedMarker(text, '~');
          else if (m.type === 'kbd') text = `<kbd>${text}</kbd>`;
        }
      }

      if (href) {
        if (text === href && /^https?:\/\//i.test(href)) return href;
        const formattedHref = /\s/.test(href) ? `<${href}>` : href;
        return `[${text}](${formattedHref})`;
      }
      return text;
    })
    .join('');
}

/** 计算字符串在等宽源码视图下的视觉列宽（中文全角按 2 列计），供表格对齐与排版引擎共享 */
export function computeVisualCellWidth(text: string): number {
  let w = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    const isWide =
      (cp >= 0x1100 && cp <= 0x115f) ||
      (cp >= 0x2e80 && cp <= 0xa4cf) ||
      (cp >= 0xac00 && cp <= 0xd7a3) ||
      (cp >= 0xf900 && cp <= 0xfaff) ||
      (cp >= 0xfe10 && cp <= 0xfe6f) ||
      (cp >= 0xff00 && cp <= 0xff60);
    w += isWide ? 2 : 1;
  }
  return w;
}

/** 将 GFM 表格表头、列对齐与数据行格式化为等宽竖线对齐的标准 Markdown 行数组 */
export function formatAlignedMarkdownTable(
  header: string[],
  aligns: Array<TableColumnAlign | null>,
  body: string[][],
): string[] {
  const colCount = Math.max(1, header.length, aligns.length, ...body.map((r) => r.length));
  const widths = Array.from({ length: colCount }, (_, colIdx) => {
    let maxW = Math.max(3, computeVisualCellWidth(header[colIdx] ?? ''));
    for (const row of body) {
      const cw = computeVisualCellWidth(row[colIdx] ?? '');
      if (cw > maxW) maxW = cw;
    }
    return Math.min(maxW, 48);
  });

  const padCell = (raw: string, targetW: number, align: TableColumnAlign | null): string => {
    const gap = Math.max(0, targetW - computeVisualCellWidth(raw));
    if (gap === 0) return raw;
    if (align === 'right') return `${' '.repeat(gap)}${raw}`;
    if (align === 'center') {
      const left = Math.floor(gap / 2);
      return `${' '.repeat(left)}${raw}${' '.repeat(gap - left)}`;
    }
    return `${raw}${' '.repeat(gap)}`;
  };

  const formatRow = (cells: string[]): string => {
    const padded = Array.from({ length: colCount }, (_, idx) =>
      padCell(cells[idx] ?? '', widths[idx], aligns[idx] ?? null),
    );
    return `| ${padded.join(' | ')} |`;
  };

  const sepRow = `| ${Array.from({ length: colCount }, (_, idx) => {
    const align = aligns[idx] ?? null;
    const w = widths[idx];
    if (align === 'center') return `:${'-'.repeat(Math.max(1, w - 2))}:`;
    if (align === 'right') return `${'-'.repeat(Math.max(2, w - 1))}:`;
    if (align === 'left') return `:${'-'.repeat(Math.max(2, w - 1))}`;
    return '-'.repeat(Math.max(3, w));
  }).join(' | ')} |`;

  return [formatRow(header), sepRow, ...body.map(formatRow)];
}

export interface SerializeMarkdownOptions {
  /** 是否对 GFM 表格列竖线做等宽对齐（知识库文档开启，避免一键排版后 180ms 被序列化抹平） */
  alignTables?: boolean;
  /** 非空文档末尾是否保留 POSIX 标准单换行符（与一键排版引擎输出一致） */
  trailingNewline?: boolean;
}

/** 构造单列 GFM 表格对齐分隔符 */
function formatTableAlignSeparator(align: unknown): string {
  if (align === 'center') return ':---:';
  if (align === 'right') return '---:';
  if (align === 'left') return ':---';
  return '---';
}

/** 将 TipTap JSON 块级节点列表序列化为标准可读 Markdown */
function serializeBlocks(
  nodes: RichTextNode[] | undefined,
  indent = '',
  options?: SerializeMarkdownOptions,
): string[] {
  if (!nodes || nodes.length === 0) return [];
  const blocks: string[] = [];

  for (const node of nodes) {
    switch (node.type) {
      case 'frontmatter': {
        const raw = typeof node.attrs?.raw === 'string' ? node.attrs.raw.trim() : '';
        if (raw) {
          blocks.push(`---\n${raw}\n---`);
        }
        break;
      }
      case 'paragraph': {
        const line = serializeInlineNodes(node.content);
        blocks.push(`${indent}${line}`);
        break;
      }
      case 'heading': {
        const level = Math.min(6, Math.max(1, Number(node.attrs?.level) || 2));
        const hashes = '#'.repeat(level);
        blocks.push(`${indent}${hashes} ${serializeInlineNodes(node.content)}`);
        break;
      }
      case 'blockquote': {
        const inner = serializeBlocks(node.content).join('\n\n');
        const quoted = inner
          .split('\n')
          .map((l) => (l ? `${indent}> ${l}` : `${indent}>`))
          .join('\n');
        blocks.push(quoted);
        break;
      }
      case 'callout': {
        const rawType = typeof node.attrs?.calloutType === 'string' ? node.attrs.calloutType : 'note';
        const upperType = rawType.toUpperCase();
        const customTitle = typeof node.attrs?.title === 'string' ? node.attrs.title.trim() : '';
        const headerLine = customTitle
          ? `${indent}> [!${upperType}] ${customTitle}`
          : `${indent}> [!${upperType}]`;
        const inner = serializeBlocks(node.content).join('\n\n');
        const bodyLines = inner
          .split('\n')
          .map((l) => (l ? `${indent}> ${l}` : `${indent}>`));
        blocks.push([headerLine, ...bodyLines].join('\n'));
        break;
      }
      case 'detailsBlock': {
        const summary = typeof node.attrs?.summary === 'string' ? node.attrs.summary.trim() : 'Details';
        const openAttr = node.attrs?.open ? ' open' : '';
        const innerRaw = serializeBlocks(node.content).join('\n\n');
        let innerIndented = innerRaw;
        if (indent) {
          innerIndented = innerRaw
            .split('\n')
            .map((l) => (l ? `${indent}${l}` : ''))
            .join('\n');
        }
        blocks.push(
          `${indent}<details${openAttr}>\n${indent}<summary>${summary}</summary>\n\n${innerIndented}\n${indent}</details>`,
        );
        break;
      }
      case 'mathBlock': {
        const latex = typeof node.attrs?.latex === 'string' ? node.attrs.latex.trim() : '';
        let latexIndented = latex;
        if (indent) {
          latexIndented = latex
            .split('\n')
            .map((l) => (l ? `${indent}${l}` : ''))
            .join('\n');
        }
        blocks.push(`${indent}$$\n${latexIndented}\n${indent}$$`);
        break;
      }
      case 'inlineToc': {
        blocks.push(`${indent}[TOC]`);
        break;
      }
      case 'footnotes': {
        const rawDefs = Array.isArray(node.attrs?.defs)
          ? (node.attrs.defs as FootnoteDef[])
          : [];
        if (rawDefs.length > 0) {
          const lines = rawDefs
            .filter((d) => d && typeof d.id === 'string' && d.id.trim())
            .map((d) => `${indent}[^${d.id.trim()}]: ${(d.text || '').trim()}`);
          if (lines.length > 0) {
            blocks.push(lines.join('\n'));
          }
        }
        break;
      }
      case 'codeBlock': {
        const lang =
          typeof node.attrs?.language === 'string' ? node.attrs.language.trim() : '';
        const code = (node.content ?? []).map((c) => c.text ?? '').join('');
        const fenceLen = Math.max(3, maxConsecutiveCharRun(code, '`') + 1);
        const fence = '`'.repeat(fenceLen);
        // 列表内嵌套代码块时为内容行补齐缩进，防止往返解析时误剥除代码本身 2 空格缩进
        let body = code;
        if (indent) {
          body = code
            .split('\n')
            .map((l) => (l ? `${indent}${l}` : ''))
            .join('\n');
        }
        blocks.push(`${indent}${fence}${lang}\n${body}\n${indent}${fence}`);
        break;
      }
      case 'image': {
        const imgMd = serializeImageNode(node);
        if (imgMd) blocks.push(`${indent}${imgMd}`);
        break;
      }
      case 'table': {
        const rows = (node.content ?? []).filter((r) => r.type === 'tableRow');
        if (rows.length > 0) {
          const mdRows = rows.map((row) =>
            (row.content ?? []).map((cell) =>
              serializeBlocks(cell.content, '', options)
                .join(' ')
                .replace(/\n+/g, ' ')
                .replace(/\|/g, '\\|')
                .trim(),
            ),
          );
          const colCount = Math.max(1, ...mdRows.map((r) => r.length));
          const pad = (r: string[]) =>
            Array.from({ length: colCount }, (_, idx) => r[idx] ?? '');
          // 优先读取首行单元格 textAlign 或表级 colAligns 属性，保持列对齐往返无损
          const tableColAligns = Array.isArray(node.attrs?.colAligns)
            ? (node.attrs.colAligns as Array<TableColumnAlign | string>)
            : [];
          const headerCells = rows[0].content ?? [];
          const resolvedAligns: Array<TableColumnAlign | null> = Array.from(
            { length: colCount },
            (_, idx) => {
              const rawAlign = headerCells[idx]?.attrs?.textAlign || tableColAligns[idx] || null;
              if (rawAlign === 'left' || rawAlign === 'center' || rawAlign === 'right') {
                return rawAlign;
              }
              return null;
            },
          );
          if (options?.alignTables) {
            const alignedLines = formatAlignedMarkdownTable(
              pad(mdRows[0]),
              resolvedAligns,
              mdRows.slice(1).map(pad),
            );
            blocks.push(alignedLines.map((l) => `${indent}${l}`).join('\n'));
          } else {
            const sepCells = resolvedAligns.map((a) => formatTableAlignSeparator(a));
            const header = `| ${pad(mdRows[0]).join(' | ')} |`;
            const sep = `| ${sepCells.join(' | ')} |`;
            const body = mdRows.slice(1).map((r) => `| ${pad(r).join(' | ')} |`);
            blocks.push([header, sep, ...body].map((l) => `${indent}${l}`).join('\n'));
          }
        }
        break;
      }
      case 'horizontalRule': {
        blocks.push(`${indent}---`);
        break;
      }
      case 'bulletList': {
        const lines: string[] = [];
        for (const item of node.content ?? []) {
          const parts = serializeListItem(item, '- ', indent, options);
          lines.push(...parts);
        }
        blocks.push(lines.join('\n'));
        break;
      }
      case 'orderedList': {
        const lines: string[] = [];
        const start = Number(node.attrs?.start) || 1;
        (node.content ?? []).forEach((item, idx) => {
          const parts = serializeListItem(item, `${start + idx}. `, indent, options);
          lines.push(...parts);
        });
        blocks.push(lines.join('\n'));
        break;
      }
      case 'taskList': {
        const lines: string[] = [];
        for (const item of node.content ?? []) {
          const checked = !!item.attrs?.checked;
          const prefix = checked ? '- [x] ' : '- [ ] ';
          const parts = serializeListItem(item, prefix, indent, options);
          lines.push(...parts);
        }
        blocks.push(lines.join('\n'));
        break;
      }
      default: {
        if (node.content) {
          blocks.push(...serializeBlocks(node.content, indent, options));
        }
      }
    }
  }

  return blocks;
}

function serializeListItem(
  item: RichTextNode,
  prefix: string,
  indent: string,
  options?: SerializeMarkdownOptions,
): string[] {
  const children = item.content ?? [];
  if (children.length === 0) return [`${indent}${prefix}`];

  const lines: string[] = [];
  children.forEach((child, idx) => {
    if (child.type === 'paragraph') {
      const text = serializeInlineNodes(child.content)
        .replace(/^\n+/, '')
        .replace(/\n+/g, ' ');
      if (idx === 0) {
        lines.push(`${indent}${prefix}${text}`);
      } else {
        // 多段列表项的续段前插入空行，确保二次解析还原为独立 <p> 而非合并成 <br>
        lines.push('');
        lines.push(`${indent}  ${text}`);
      }
    } else if (
      child.type === 'bulletList' ||
      child.type === 'orderedList' ||
      child.type === 'taskList'
    ) {
      lines.push(...serializeBlocks([child], `${indent}  `, options));
    } else {
      const nested = serializeBlocks([child], idx === 0 ? '' : `${indent}  `, options);
      if (idx === 0 && nested.length > 0) {
        lines.push(`${indent}${prefix}${nested[0]}`);
        lines.push(...nested.slice(1));
      } else {
        lines.push(...nested);
      }
    }
  });
  return lines;
}

/**
 * 将 TipTap JSONContent 抽象语法树确定性地序列化为干净可读的标准 Markdown。
 */
export function tiptapJsonToMarkdown(
  doc: RichTextNode | null | undefined,
  options?: SerializeMarkdownOptions,
): string {
  if (!doc || !doc.content) return '';
  const blocks = serializeBlocks(doc.content, '', options);
  const joined = blocks.join('\n\n').replace(/\n{3,}/g, '\n\n');
  if (!joined.trim()) return '';
  const trimmed = joined.trimEnd();
  return options?.trailingNewline ? `${trimmed}\n` : trimmed;
}

function normalizeCopiedWhitespace(text: string): string {
  // WebKit / ProseMirror 编辑时常插入 U+00A0 (NBSP)，统一归化为标准 ASCII 空格
  return text.replace(/\u00a0/g, ' ');
}

function extractInlinePlainText(nodes: RichTextNode[] | undefined): string {
  if (!nodes || nodes.length === 0) return '';
  return nodes
    .map((node) => {
      if (node.type === 'hardBreak') return '\n';
      if (node.type === 'mathInline') return String(node.attrs?.latex ?? '');
      if (node.type === 'text') return normalizeCopiedWhitespace(node.text ?? '');
      if (node.content) return extractInlinePlainText(node.content);
      return '';
    })
    .join('');
}

function serializePlainListItem(item: RichTextNode, prefix: string, indent: string): string[] {
  const children = item.content ?? [];
  if (children.length === 0) return [`${indent}${prefix}`.trimEnd()];

  const lines: string[] = [];
  children.forEach((child, idx) => {
    if (child.type === 'paragraph') {
      const text = extractInlinePlainText(child.content);
      if (idx === 0) {
        lines.push(`${indent}${prefix}${text}`);
      } else {
        lines.push(`${indent}  ${text}`);
      }
    } else if (
      child.type === 'bulletList' ||
      child.type === 'orderedList' ||
      child.type === 'taskList'
    ) {
      lines.push(...serializePlainBlocks([child], `${indent}  `));
    } else {
      const nested = serializePlainBlocks([child], idx === 0 ? '' : `${indent}  `);
      if (idx === 0 && nested.length > 0) {
        lines.push(`${indent}${prefix}${nested[0]}`);
        lines.push(...nested.slice(1));
      } else {
        lines.push(...nested);
      }
    }
  });
  return lines;
}

function serializePlainBlocks(nodes: RichTextNode[] | undefined, indent = ''): string[] {
  if (!nodes || nodes.length === 0) return [];
  const lines: string[] = [];

  for (const node of nodes) {
    switch (node.type) {
      case 'paragraph':
      case 'heading': {
        lines.push(`${indent}${extractInlinePlainText(node.content)}`);
        break;
      }
      case 'codeBlock': {
        const code = normalizeCopiedWhitespace(
          (node.content ?? []).map((c) => c.text ?? '').join(''),
        );
        lines.push(
          code
            .split('\n')
            .map((l) => `${indent}${l}`)
            .join('\n'),
        );
        break;
      }
      case 'mathBlock': {
        const latex = normalizeCopiedWhitespace(String(node.attrs?.latex ?? ''));
        lines.push(`${indent}${latex}`);
        break;
      }
      case 'blockquote':
      case 'callout':
      case 'detailsBlock': {
        lines.push(...serializePlainBlocks(node.content, indent));
        break;
      }
      case 'bulletList': {
        for (const item of node.content ?? []) {
          lines.push(...serializePlainListItem(item, '- ', indent));
        }
        break;
      }
      case 'orderedList': {
        const start = Number(node.attrs?.start) || 1;
        (node.content ?? []).forEach((item, idx) => {
          lines.push(...serializePlainListItem(item, `${start + idx}. `, indent));
        });
        break;
      }
      case 'taskList': {
        for (const item of node.content ?? []) {
          const prefix = item.attrs?.checked ? '- [x] ' : '- [ ] ';
          lines.push(...serializePlainListItem(item, prefix, indent));
        }
        break;
      }
      case 'horizontalRule': {
        lines.push(`${indent}---`);
        break;
      }
      case 'text': {
        lines.push(normalizeCopiedWhitespace(node.text ?? ''));
        break;
      }
      default: {
        if (node.content) {
          lines.push(...serializePlainBlocks(node.content, indent));
        }
      }
    }
  }
  return lines;
}

const UNWRAPPABLE_SLICE_CONTAINERS = new Set([
  'bulletList',
  'orderedList',
  'taskList',
  'listItem',
  'taskItem',
  'blockquote',
  'callout',
]);

/**
 * 将 ProseMirror/TipTap 选区切片序列化为精确单换行纯文本（用于桌面便签纯文本复制）。
 */
export function tiptapSliceToPlainText(
  nodes: RichTextNode[] | null | undefined,
  openStart = 0,
): string {
  if (!nodes || nodes.length === 0) return '';

  let current = nodes;
  let remainingOpen = Math.max(0, openStart);
  while (
    remainingOpen > 0 &&
    current.length === 1 &&
    current[0].type &&
    UNWRAPPABLE_SLICE_CONTAINERS.has(current[0].type) &&
    current[0].content &&
    current[0].content.length === 1
  ) {
    current = current[0].content;
    remainingOpen -= 1;
  }

  return serializePlainBlocks(current).join('\n');
}

/**
 * 剥离 Markdown 标记生成纯净摘要文本，供搜索结果、复盘和待办标题派生使用。
 */
export function markdownToPlainText(md: string): string {
  if (!md) return '';
  const fm = extractFrontmatter(md);
  const body = fm ? fm.body : md;
  const stripped = extractInlineCodeSpans(
    body
      .replace(/\r\n?/g, '\n')
      .replace(/```[^\n]*\n?([\s\S]*?)```/g, (_m, inner: string) => inner.trim())
      .replace(/~~~[^\n]*\n?([\s\S]*?)~~~/g, (_m, inner: string) => inner.trim()),
    (code) => code,
  );
  return stripped
    .replace(/<!--[\s\S]*?-->/g, '')
    // 先剥离图片语法再剥离链接，避免残留孤立叹号 `!`
    .replace(/!\[([^\]]*)\]\([^)\n]+\)(?:\{[^}\n]+\})?/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '$1')
    .replace(
      /<\/?(?:details|summary|p|div|center|h[1-6]|a|img|picture|source|strong|b|em|i|s|del|mark|code|hr|u|kbd|sup|sub|br)\b[^>]*>/gi,
      '',
    )
    .replace(/\*\*([^*\n]+?)\*\*/g, '$1')
    .replace(/==([^=\n]+?)==/g, '$1')
    .replace(/~~([^~\n]+?)~~/g, '$1')
    .replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, '$1$2')
    .replace(/^\s*#{1,6}\s+/gm, '')
    .replace(/^\s*>\s*\[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/gim, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^\s*[-*]\s+\[[ xX]\]\s*/gm, '')
    .replace(/^\s*[-*]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * 统计 Markdown 正文中的复选框总数与已完成数（严格跳过围栏代码块，供看板卡片与桌面便签复用）
 */
export function countMarkdownChecklist(md: string): { done: number; total: number } {
  if (!md) return { done: 0, total: 0 };
  const lines = md.replace(/\r\n?/g, '\n').split('\n');
  let fence: CodeFenceState | null = null;
  let total = 0;
  let done = 0;
  for (const line of lines) {
    if (fence) {
      if (isCodeFenceClose(line, fence)) fence = null;
      continue;
    }
    const start = matchCodeFenceStart(line);
    if (start) {
      fence = start;
      continue;
    }
    const m = line.match(/^\s*[-*]\s+\[([ xX])\](?:\s+.*|\s*)$/);
    if (m) {
      total += 1;
      if (m[1].toLowerCase() === 'x') done += 1;
    }
  }
  return { done, total };
}

/**
 * 原地切换第 N 个（0-based）Markdown 任务清单复选框（`- [ ]` <-> `- [x]`），严格跳过围栏代码块。
 */
export function toggleMarkdownTaskItem(md: string, targetIndex: number): string {
  if (targetIndex < 0 || !md) return md;
  let seen = 0;
  let fence: CodeFenceState | null = null;
  return md
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => {
      if (fence) {
        if (isCodeFenceClose(line, fence)) fence = null;
        return line;
      }
      const start = matchCodeFenceStart(line);
      if (start) {
        fence = start;
        return line;
      }
      const m = line.match(/^(\s*[-*]\s+\[)([ xX])(\](?:\s+.*|\s*))$/);
      if (!m) return line;
      if (seen === targetIndex) {
        seen += 1;
        const nextMark = m[2].toLowerCase() === 'x' ? ' ' : 'x';
        return `${m[1]}${nextMark}${m[3]}`;
      }
      seen += 1;
      return line;
    })
    .join('\n');
}

function stripWrappingQuotes(s: string): string {
  const t = s.trim();
  if (
    t.length >= 2 &&
    ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'")))
  ) {
    return t.slice(1, -1).trim();
  }
  return t;
}

function looksLikeSingleLocalPath(line: string): boolean {
  const s = stripWrappingQuotes(line);
  if (!s || /^https?:\/\//i.test(s)) return false;
  if (/^file:\/\//i.test(s)) return true;
  if (/^~\/.+/.test(s)) return true;
  // Windows 绝对路径：C:\... 或 D:/...
  if (/^[a-zA-Z]:[\\/].+/.test(s)) return true;
  // macOS / Linux 常见系统根路径（避免误伤 /api/v1 等斜杠文本）
  if (
    /^\/(Users|Volumes|Library|Applications|System|private|var|tmp|home|mnt|opt|srv|data|root)\/.+/.test(
      s,
    )
  ) {
    return true;
  }
  return false;
}

/**
 * 识别粘贴的纯文本是否全部由本地文件路径构成（支持访达 / Paste / 微信路径与 file:// URI）。
 */
export function extractLocalFilePaths(raw: string): string[] {
  const lines = (raw || '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0 || lines.length > 20) return [];
  if (lines.every(looksLikeSingleLocalPath)) {
    return lines;
  }
  return [];
}
