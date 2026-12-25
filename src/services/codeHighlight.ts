import { createLowlight } from 'lowlight';
import bash from 'highlight.js/lib/languages/bash';
import c from 'highlight.js/lib/languages/c';
import cpp from 'highlight.js/lib/languages/cpp';
import csharp from 'highlight.js/lib/languages/csharp';
import css from 'highlight.js/lib/languages/css';
import diff from 'highlight.js/lib/languages/diff';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import go from 'highlight.js/lib/languages/go';
import ini from 'highlight.js/lib/languages/ini';
import java from 'highlight.js/lib/languages/java';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import kotlin from 'highlight.js/lib/languages/kotlin';
import markdown from 'highlight.js/lib/languages/markdown';
import php from 'highlight.js/lib/languages/php';
import python from 'highlight.js/lib/languages/python';
import ruby from 'highlight.js/lib/languages/ruby';
import rust from 'highlight.js/lib/languages/rust';
import scss from 'highlight.js/lib/languages/scss';
import sql from 'highlight.js/lib/languages/sql';
import swift from 'highlight.js/lib/languages/swift';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';
import { escapeHtml } from '@/domain/markdown';

export interface CodeLanguageOption {
  id: string;
  label: string;
  aliases: string[];
}

/** 供代码块语言下拉搜索选择器与别名解析复用的精选语言目录 */
export const SUPPORTED_CODE_LANGUAGES: readonly CodeLanguageOption[] = [
  { id: '', label: 'Plain Text', aliases: ['text', 'txt', 'plain', 'plaintext'] },
  { id: 'typescript', label: 'TypeScript', aliases: ['ts', 'tsx'] },
  { id: 'javascript', label: 'JavaScript', aliases: ['js', 'jsx', 'mjs', 'cjs'] },
  { id: 'python', label: 'Python', aliases: ['py'] },
  { id: 'rust', label: 'Rust', aliases: ['rs'] },
  { id: 'go', label: 'Go', aliases: ['golang'] },
  { id: 'java', label: 'Java', aliases: [] },
  { id: 'c', label: 'C', aliases: ['h'] },
  { id: 'cpp', label: 'C++', aliases: ['cc', 'cxx', 'hpp', 'c++'] },
  { id: 'csharp', label: 'C#', aliases: ['cs', 'c#'] },
  { id: 'swift', label: 'Swift', aliases: [] },
  { id: 'kotlin', label: 'Kotlin', aliases: ['kt'] },
  { id: 'php', label: 'PHP', aliases: [] },
  { id: 'ruby', label: 'Ruby', aliases: ['rb'] },
  { id: 'bash', label: 'Shell / Bash', aliases: ['sh', 'zsh', 'shell', 'console'] },
  { id: 'sql', label: 'SQL', aliases: ['mysql', 'pgsql', 'postgres', 'sqlite'] },
  { id: 'json', label: 'JSON', aliases: ['jsonc', 'json5'] },
  { id: 'yaml', label: 'YAML', aliases: ['yml'] },
  { id: 'xml', label: 'HTML / XML', aliases: ['html', 'svg', 'vue', 'svelte'] },
  { id: 'css', label: 'CSS', aliases: [] },
  { id: 'scss', label: 'SCSS', aliases: ['sass', 'less'] },
  { id: 'markdown', label: 'Markdown', aliases: ['md'] },
  { id: 'dockerfile', label: 'Dockerfile', aliases: ['docker'] },
  { id: 'ini', label: 'TOML / INI', aliases: ['toml', 'conf', 'cfg', 'env'] },
  { id: 'diff', label: 'Diff / Patch', aliases: ['patch'] },
  { id: 'mermaid', label: 'Mermaid', aliases: [] },
  { id: 'latex', label: 'LaTeX', aliases: ['tex', 'math'] },
  { id: 'lua', label: 'Lua', aliases: [] },
  { id: 'dart', label: 'Dart', aliases: [] },
  { id: 'powershell', label: 'PowerShell', aliases: ['ps', 'ps1', 'pwsh'] },
  { id: 'nginx', label: 'Nginx', aliases: ['nginxconf'] },
  { id: 'graphql', label: 'GraphQL', aliases: ['gql'] },
  { id: 'r', label: 'R', aliases: [] },
  { id: 'scala', label: 'Scala', aliases: [] },
  { id: 'perl', label: 'Perl', aliases: ['pl', 'pm'] },
  { id: 'elixir', label: 'Elixir', aliases: ['ex', 'exs'] },
  { id: 'haskell', label: 'Haskell', aliases: ['hs'] },
  { id: 'objectivec', label: 'Objective-C', aliases: ['objc', 'obj-c', 'mm'] },
  { id: 'makefile', label: 'Makefile', aliases: ['mk', 'make'] },
  { id: 'groovy', label: 'Groovy', aliases: ['gradle'] },
  { id: 'protobuf', label: 'Protobuf', aliases: ['proto'] },
  { id: 'cmake', label: 'CMake', aliases: [] },
] as const;

/** 冷门与扩展语种的按需动态导入注册表（零首包占用，仅代码块使用到时才异步拉取） */
type HljsLangLoader = () => Promise<{ default: Parameters<typeof anchorLowlight.register>[1] }>;

const LAZY_CODE_LANGUAGES: Record<string, HljsLangLoader> = {
  latex: () => import('highlight.js/lib/languages/latex'),
  lua: () => import('highlight.js/lib/languages/lua'),
  dart: () => import('highlight.js/lib/languages/dart'),
  powershell: () => import('highlight.js/lib/languages/powershell'),
  nginx: () => import('highlight.js/lib/languages/nginx'),
  graphql: () => import('highlight.js/lib/languages/graphql'),
  r: () => import('highlight.js/lib/languages/r'),
  scala: () => import('highlight.js/lib/languages/scala'),
  perl: () => import('highlight.js/lib/languages/perl'),
  elixir: () => import('highlight.js/lib/languages/elixir'),
  haskell: () => import('highlight.js/lib/languages/haskell'),
  objectivec: () => import('highlight.js/lib/languages/objectivec'),
  makefile: () => import('highlight.js/lib/languages/makefile'),
  groovy: () => import('highlight.js/lib/languages/groovy'),
  protobuf: () => import('highlight.js/lib/languages/protobuf'),
  cmake: () => import('highlight.js/lib/languages/cmake'),
};

const lazyLangLoadingPromises = new Map<string, Promise<boolean>>();

const ALIAS_MAP: Record<string, string> = {};
for (const opt of SUPPORTED_CODE_LANGUAGES) {
  if (opt.id) {
    ALIAS_MAP[opt.id.toLowerCase()] = opt.id;
  }
  for (const alias of opt.aliases) {
    ALIAS_MAP[alias.toLowerCase()] = opt.id;
  }
}

/** 构造全局复用的极轻量 lowlight 实例（仅静态注册高频 24 种语言，严控打包体积） */
export const anchorLowlight = createLowlight({
  bash,
  c,
  cpp,
  csharp,
  css,
  diff,
  dockerfile,
  go,
  ini,
  java,
  javascript,
  json,
  kotlin,
  markdown,
  php,
  python,
  ruby,
  rust,
  scss,
  sql,
  swift,
  typescript,
  xml,
  yaml,
});

// 注册常用短别名，保障 TipTap CodeBlockLowlight 直接命中对应语法
anchorLowlight.registerAlias({
  typescript: ['ts', 'tsx'],
  javascript: ['js', 'jsx', 'mjs', 'cjs'],
  python: ['py'],
  rust: ['rs'],
  go: ['golang'],
  cpp: ['cc', 'cxx', 'hpp', 'c++'],
  csharp: ['cs', 'c#'],
  kotlin: ['kt'],
  ruby: ['rb'],
  bash: ['sh', 'zsh', 'shell', 'console'],
  sql: ['mysql', 'pgsql', 'postgres', 'sqlite'],
  json: ['jsonc', 'json5'],
  yaml: ['yml'],
  xml: ['html', 'svg', 'vue', 'svelte'],
  scss: ['sass', 'less'],
  markdown: ['md'],
  dockerfile: ['docker'],
  ini: ['toml', 'conf', 'cfg', 'env'],
  diff: ['patch'],
});

const HIGHLIGHT_CACHE_MAX = 256;
const highlightCache = new Map<string, string>();

/** 将用户输入的语言短码或大小写变体规范化为 lowlight 已注册语言标识 */
export function normalizeCodeLanguage(raw: string | undefined | null): string {
  const clean = (raw || '').trim().toLowerCase();
  if (!clean) return '';
  if (Object.prototype.hasOwnProperty.call(ALIAS_MAP, clean)) {
    return ALIAS_MAP[clean];
  }
  if (anchorLowlight.registered(clean)) {
    return clean;
  }
  return clean;
}

/** 获取指定语言标识的友好展示名称 */
export function getCodeLanguageLabel(raw: string | undefined | null): string {
  const norm = normalizeCodeLanguage(raw);
  const found = SUPPORTED_CODE_LANGUAGES.find((item) => item.id === norm);
  if (found) return found.label;
  return (raw || '').trim() || 'Plain Text';
}

interface HastNodeLike {
  type?: string;
  value?: string;
  properties?: { className?: unknown };
  children?: HastNodeLike[];
}

/** 将 lowlight 产出的 HAST 节点树安全序列化为纯 HTML 片段（仅允许 hljs 类名） */
function serializeHastNodes(nodes: HastNodeLike[]): string {
  let out = '';
  for (const node of nodes) {
    if (node.type === 'text' && typeof node.value === 'string') {
      out += escapeHtml(node.value);
    } else if (node.type === 'element') {
      const classes = Array.isArray(node.properties?.className)
        ? node.properties.className
            .map((c: unknown) => String(c))
            .filter((c: string) => /^hljs-[a-zA-Z0-9_-]+$/.test(c) || c === 'hljs')
        : [];
      const clsAttr = classes.length > 0 ? ` class="${classes.join(' ')}"` : '';
      const inner = serializeHastNodes(node.children || []);
      out += `<span${clsAttr}>${inner}</span>`;
    }
  }
  return out;
}

/** 按需异步加载并注册冷门/扩展语种语法定义，加载完成后返回 true 以触发界面重绘 */
export async function ensureCodeLanguageLoaded(rawLang: string | undefined | null): Promise<boolean> {
  const norm = normalizeCodeLanguage(rawLang);
  if (!norm || norm === 'mermaid' || anchorLowlight.registered(norm)) {
    return false;
  }
  const loader = LAZY_CODE_LANGUAGES[norm];
  if (!loader) return false;
  const inflight = lazyLangLoadingPromises.get(norm);
  if (inflight) return inflight;

  const task = loader()
    .then((mod) => {
      if (mod?.default) {
        anchorLowlight.register(norm, mod.default);
        const opt = SUPPORTED_CODE_LANGUAGES.find((item) => item.id === norm);
        if (opt && opt.aliases.length > 0) {
          anchorLowlight.registerAlias({ [norm]: opt.aliases });
        }
        highlightCache.clear();
        return true;
      }
      return false;
    })
    .catch(() => {
      lazyLangLoadingPromises.delete(norm);
      return false;
    });

  lazyLangLoadingPromises.set(norm, task);
  return task;
}

/** 扫描整篇 Markdown 中出现的代码围栏语言（含列表缩进与引用/提示块内嵌套围栏）并按需并发预加载冷门语种 */
export async function ensureDocumentCodeLanguages(markdown: string): Promise<boolean> {
  const langs = new Set<string>();
  const re = /^[ \t>]*(?:```+|~~~+)[ \t]*([a-zA-Z0-9_+#-]+)/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(markdown || '')) !== null) {
    const norm = normalizeCodeLanguage(m[1]);
    if (norm && !anchorLowlight.registered(norm) && LAZY_CODE_LANGUAGES[norm]) {
      langs.add(norm);
    }
  }
  if (langs.size === 0) return false;
  const results = await Promise.all(Array.from(langs).map((lang) => ensureCodeLanguageLoaded(lang)));
  return results.some(Boolean);
}

/** 对代码文本执行同步语法高亮并写入有界 LRU 缓存，消除阅读态与分屏重复词法扫描 */
export function highlightCodeToHtml(code: string, rawLang?: string): string {
  const src = code || '';
  if (!src) return '';
  const lang = normalizeCodeLanguage(rawLang);
  if (!lang || lang === 'mermaid' || !anchorLowlight.registered(lang)) {
    return escapeHtml(src);
  }
  // 超大单代码块（> 120 KB）直接跳过高亮，确保大文档渲染零卡顿
  if (src.length > 120_000) {
    return escapeHtml(src);
  }
  const cacheKey = `${lang}\u0000${src}`;
  const cached = highlightCache.get(cacheKey);
  if (cached !== undefined) {
    highlightCache.delete(cacheKey);
    highlightCache.set(cacheKey, cached);
    return cached;
  }

  let html: string;
  try {
    const tree = anchorLowlight.highlight(lang, src) as unknown as { children?: HastNodeLike[] };
    html = serializeHastNodes(tree.children || []);
  } catch {
    html = escapeHtml(src);
  }

  highlightCache.set(cacheKey, html);
  if (highlightCache.size > HIGHLIGHT_CACHE_MAX) {
    const oldestKey = highlightCache.keys().next().value;
    if (oldestKey !== undefined) {
      highlightCache.delete(oldestKey);
    }
  }
  return html;
}

// 逐行包裹函数唯一实现位于 domain/markdown.ts（避免双向导入循环），此处再导出保持调用方口径一致
export { wrapCodeHtmlIntoLines } from '@/domain/markdown';
