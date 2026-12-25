# 主题与视觉规范（THEMING）

> 基线：v1.9.0。本文说明锚点移动端的视觉系统怎么运转：**用户选了什么（偏好）→ 写入根节点哪个属性 → 哪份 CSS 变量生效 → 首帧为什么不会闪白 → 旧内核为什么不会白屏**。
> 配套：[ARCHITECTURE.md](./ARCHITECTURE.md)（启动链路）、[DATA-MODEL.md](./DATA-MODEL.md) §4（`UiPrefs` 的存储与迁移）、[FEATURES.md](./FEATURES.md) §11（外观能力清单）。

---

## 1. 一句话结论

- **默认外观**：`theme = system`（跟随系统）· `uiSkin = frost-night`（满船星河）· `uiAccent = green`（航标绿）· `fontScale = md`（正常）· `lang = zh`。定义在 `src/storage/db.ts` 的 `DEFAULT_PREFS`（`PREFS_VERSION = 2`）。
- **11 套诗境皮肤**（5 组）：1 套动态基准（`nautical` 海月潮生）+ 10 套固定浅色/深色古典诗境。
- **5 档强调色**：`brass` 黄铜（兜底色）、`blue` 系统蓝、`chart` 海图蓝、`green` 航标绿、`graphite` 石墨。
- **4 档字号**：`sm` 0.875 / `md` 1 / `lg` 1.125 / `xl` 1.25，通过根节点 `data-font` 覆盖 `--fs`，所有内联字号写成 `calc(Npx * var(--fs))`。
- **四个根属性正交**：`data-skin`（皮肤色板）、`data-theme`（明暗极性）、`data-accent`（强调主色）、`data-font`（字号档位），外加 `lang`。页面只改属性，不逐组件传主题。
- **样式只由 CSS 变量驱动**：`tokens.css` 1,506 行 / 1,146 条变量声明 / 142 个唯一变量名；4 个 CSS 文件合计 **1,154 条声明 / 144 个唯一变量名**（详见 §7 口径）。

> 注意区分两个「默认」：`DEFAULT_POETIC_SKIN = 'nautical'` 只是**非法皮肤标识的安全回落值**（`normalizePoeticSkinId` 找不到时退回海月潮生），**不是**用户默认皮肤；用户默认是 `frost-night`（`DEFAULT_PREFS.uiSkin`）。

---

## 2. 数据流：偏好从哪来、写到哪去

```mermaid
flowchart LR
    U["用户在『设置 → 主题设置 / 字体设置』点选"] --> UP["updatePrefs(patch)（store/workbench.ts）"]
    UP --> P["kv.prefs（IndexedDB）"]
    UP --> LS["localStorage anchor_mobile_prefs_v1"]
    P --> AP["App.tsx useEffect([prefs])"]
    AP --> T["lib/theme.ts · applyPrefsToRoot(prefs)"]
    T --> D["domain/poeticThemes.ts · applyPoeticAppearanceToRoot(root, …)"]
    D --> A1["dataset.skin（生效皮肤，可能回落 nautical）"]
    D --> A2["dataset.theme（生效极性 light / dark）"]
    D --> A3["dataset.accent（合法强调色，否则保留原值 / 缺省 brass）"]
    D --> A4["root.lang = 'zh-CN' | 'en'"]
    T --> A5["dataset.font = fontScale || 'md'"]
    T --> A6["meta[name=theme-color] = 计算后的 --canvas"]
    LS -.->|"下一次冷启动：index.html 首帧脚本"| F["首帧预挂载（React 挂载前）"]
```

### 2.1 三层落点

| 层 | 位置 | 作用 |
| --- | --- | --- |
| 首帧内联脚本 | `index.html` 末尾 `<script>` | 读 `localStorage['anchor_mobile_prefs_v1']`，在业务 JS 加载前把 `data-skin / data-theme / data-accent / data-font` 写到 `<html>`，避免冷启动闪白；同时补 `lang` 不变（保持模板里的 `zh-CN`，由 React 层改写） |
| React 应用层 | `src/lib/theme.ts` `applyPrefsToRoot` | 复用 `applyPoeticAppearanceToRoot`（与 PC 端同一份逻辑），再补 `data-font`、`meta[name=theme-color]`，并返回最终生效极性供 `App.tsx` 状态使用 |
| 系统变化监听 | `App.tsx` `matchMedia('(prefers-color-scheme: dark)')` | 任何变化时重新 `applyPrefsToRoot(store.getState().prefs)`；对固定极性皮肤结果不变，对 `nautical` 或任意皮肤的 `theme='system'` 即时生效 |

> `src/lib/theme.ts` 顶部注释提到「把实色画布底色写入 `--mobile-canvas-bg`」——**当前实现没有写这个变量**（全仓 grep 仅注释命中）。iOS 状态栏底色实际靠 `meta[name=theme-color]` 与 `--canvas` 生效。改动状态栏表现时请以此为准。

### 2.2 设置界面入口（`src/components/SettingsSheet.tsx`）

- 「外观与偏好」分组下两个二级页：
  - **主题设置**（`page = 'theme'`）：三段控件 `浅色 / 深色 / 自动` + 11 套诗境 2 列画廊 + 5 档强调色色点；右侧摘要为 `${THEME_MODE_LABEL[prefs.theme]} · ${皮肤中文名}`。
  - **字体设置**（`page = 'font'`）：4 档字号分段 + 「锚点 · 记录每一天」实时预览。
- 皮肤画廊直接遍历 `POETIC_THEMES`，每张卡用 `canvasBg / canvasBgDark` 与 `surfaceBg / surfaceBgDark` 画缩略块，边框取 `preset.accent`；暗态判断 `preset.polarity === 'dark' || (preset.polarity === 'dynamic' && polarity === 'dark')`。
- **选固定皮肤联动深浅**：`selectSkin` 选中非 `dynamic` 诗境时同时 `updatePrefs({ uiSkin, theme: preset.polarity })`；选中 `nautical` 只改 `uiSkin`，保留用户当前的浅 / 深 / 自动选择。
- 主题说明文案由 `skinPreset.polarity` 与 `polarity` 推导：显式深浅与固定诗境极性相反时提示「当前改用通用海图色板渲染」。
- 「主题、诗境皮肤与强调色仅保存在本机，不随同步写入仓库。」——它们是 `UiPrefs`，不是 `WorkspaceData`，不进 JSON 分片（见 [DATA-MODEL.md](./DATA-MODEL.md) §4）。

---

## 3. 11 套诗境皮肤

### 3.1 元数据总表（`src/domain/poeticThemes.ts` 的 `POETIC_THEMES`）

| # | id | 中文名 | 英文名 | 分组 | 极性 | 画布色 `canvasBg`（暗态 `canvasBgDark` 同值） | 纸面色 `surfaceBg` | 预设主色 `accent` |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `nautical` | 海月潮生 | Tidal Moon | 原生基准 Native | `dynamic` | `#E9F0F1` / 暗 `#151E26` | `#FFFFFF` / `#1F2A35` | `#9A7330` |
| 2 | `lapis` | 雨过天青 | Celadon Sky | 研发技术 Tech | `light` | `#E6EEF7` | `#FFFFFF` | `#4870AC` |
| 3 | `bamboo` | 茂林修竹 | Bamboo Grove | 研发技术 Tech | `light` | `#E6F0EB` | `#FFFFFF` | `#2E9466` |
| 4 | `briefing` | 云帆沧海 | Ocean Sail | 汇报出版 Briefing | `light` | `#E3EBF4` | `#FFFFFF` | `#1A365D` |
| 5 | `column` | 红炉点雪 | Crimson Snow | 汇报出版 Column | `light` | `#EFEFF2` | `#FFFFFF` | `#D7191A` |
| 6 | `academic` | 方塘一鉴 | Mirror Pond | 汇报出版 Academic | `light` | `#EAE9E3` | `#FCFBF9` | `#1E4E8C` |
| 7 | `flexoki` | 晴窗日暖 | Sunny Window | 纸墨人文 Paper & Ink | `light` | `#EFECE0` | `#FFFCF0` | `#BC5215` |
| 8 | `newsprint` | 秋水文章 | Autumn Prose | 纸墨人文 Editorial | `light` | `#E7E1D6` | `#F8F5EE` | `#8F3529` |
| 9 | `xuan` | 松烟点绛 | Pine Cinnabar | 纸墨人文 Classic | `light` | `#E4D9C5` | `#F5ECDC` | `#B83B2E` |
| 10 | `frost-night` | 满船星河 | Starlit Boat | 夜读打印 Night | `dark` | `#212630` | `#2E3440` | `#88C0D0` |
| 11 | `pure-print` | 淡墨留白 | Pale Ink | 夜读打印 Print | `light` | `#F4F4F4` | `#FFFFFF` | `#141414` |

- 数组顺序即设置页画廊顺序（按「高频工作流 + 四大板块」排列）。`nautical` 是唯一 `dynamic` 极性的皮肤；`frost-night` 是唯一固定 `dark` 的皮肤；其余 9 套固定 `light`。
- 每套还带 `taglineZh/En`（定位短句）、`poemZh/En`（配诗句）、`accentInk`（主按钮对比文字色）、`accentSoft`（柔和浅底）、`exportPalette`（26 个正文/代码/表格色）、`typography`（标题/引用/表格变体、字重、行高等）、`thumb`（缩略卡参数）。**这些字段是与 PC 端共享的数据源**，移动端当前只在设置画廊消费 `canvasBg* / surfaceBg* / accent / nameZh / polarity`；`exportPalette / typography / thumb / poem* / tagline*` 尚未被移动端渲染层引用（移动端阅读层走 `m-md-prose` + `tokens.css` 的 `[data-skin]` 色板）。新增阅读排版时应优先消费它们而不是硬编码颜色。

### 3.2 结构类型（`PoeticThemePreset`）

```ts
interface PoeticThemePreset {
  id: PoeticSkinId;
  nameZh; nameEn; groupZh; groupEn; taglineZh; taglineEn; poemZh; poemEn: string;
  polarity: 'dynamic' | 'light' | 'dark';
  canvasBg; canvasBgDark; surfaceBg; surfaceBgDark: string;
  accent; accentInk; accentSoft: string;
  exportPalette: { text1; text2; text3; border; subtleBg; linkColor; markBg;
    inlineCodeBg; inlineCodeFg; quoteBg; quoteBar; quoteBorder?;
    thBg; thFg; zebraBg; codeBg; codeHeaderBg; codeBorder; codeFg;
    codeComment; codeKeyword; codeString; codeNumber; codeFunction; codeType; codeVar };
  typography: { headingSerif; bodySerif; justifyBody?; lineHeight; paperRadius;
    h1Variant: PoeticHeadingVariant; h2Variant: PoeticH2Variant;
    quoteVariant: PoeticQuoteVariant; tableVariant: PoeticTableVariant;
    strongHighlightBg?; noFillPrint? };
  thumb: { bg; h1Bg; h1Bar; h1CenterShort?; h1Text; quoteBg; quoteBar; text };
}
```

变体枚举：`PoeticHeadingVariant` = `underline | centered-short-bar | banner | centered-plain | double-rule | classic-frame | minimal`；`PoeticH2Variant` = `underline | left-fade | hash-prefix | left-bar-underline | inline-red-underline | plain | left-bar | brackets`；`PoeticQuoteVariant` = `soft-left | theorem-box | top-bottom-rule | plain-line`；`PoeticTableVariant` = `default | banner-header | three-line | no-vertical | plain`。

### 3.3 解析函数（纯函数，全部可单测）

| 函数 | 输入 → 输出 | 规则 |
| --- | --- | --- |
| `getPoeticThemePreset(skin)` | 任意值 → 预设 | 非法值经 `normalizePoeticSkinId` 回落 `nautical` |
| `getPoeticThemeName(skin, lang)` | → `nameZh` / `nameEn` | `lang === 'en'` 取英文名 |
| `resolveEffectivePolarity(uiSkin, themeMode, prefersDark)` | → `'light' \| 'dark'` | **移动端调整**：`themeMode === 'dark'` → `dark`；`'light'` → `light`（显式深浅永远优先于皮肤固有极性）；`'system'` 时：皮肤 `dark` → `dark`，皮肤 `light` → `light`，`dynamic` → 跟随 `prefersDark` |
| `resolveEffectiveSkin(uiSkin, polarity)` | → 生效 `PoeticSkinId` | 固定浅皮肤 + 深极性、或固定深皮肤 + 浅极性 → 回落 `nautical`（通用海图色板，由 `data-theme` 决定浅深）；否则原皮肤；`nautical` 始终返回自身 |
| `getPoeticCanvasBg(uiSkin, polarity)` | → 实色画布底 | 暗态取 `canvasBgDark`，浅态 `canvasBg`（当前移动端未被调用，保留供首帧/预览复用） |
| `applyPoeticAppearanceToRoot(root, opts)` | → 生效极性 | 写 `root.dataset.skin / theme / accent` 与 `root.lang`；`opts.uiAccent` 合法（`isAccentColor`）才写 `data-accent`，否则**仅当根节点还没有 `data-accent` 时**兜底写 `'brass'`；`lang === 'en'` → `'en'`，否则 `'zh-CN'`；`prefersDark` 未传时读 `matchMedia` |

> 这段逻辑与 `index.html` 首帧脚本里的手写版本**必须保持一致**（皮肤极性表：`frost-night` → dark、`nautical` → dynamic、其余 → light）。改 `poeticThemes.ts` 时同步改 `index.html`，否则冷启动首帧与 React 挂载后会出现一次极性跳变。
>
> 移动端与 PC 端的差异（注释中明示）：PC 端固定诗境只有单一纸墨色板，先判预设极性；移动端改为**显式浅 / 深优先**，配合 `tokens.css` 只对 `nautical` 设原配色板（`tokens.css` 中没有 `:root[data-skin="nautical"]` 块，它直接吃 `:root[data-theme=...]` 的海图色板），使「浅色 / 深色 / 自动」三态在任意皮肤下都能切换并立即生效。

### 3.4 三态 × 皮肤的生效矩阵（举例）

| 偏好 `theme` | 偏好 `uiSkin` | 生效 `data-theme` | 生效 `data-skin` | 观感 |
| --- | --- | --- | --- | --- |
| `system`（系统深） | `frost-night` | `dark` | `frost-night` | 满船星河深色（默认组合） |
| `system`（系统浅） | `frost-night` | `dark` | `frost-night` | 固定深色，不随系统变浅 |
| `light` | `frost-night` | `light` | `nautical` | 回落通用海图浅色 |
| `dark` | `lapis` | `dark` | `nautical` | 回落通用海图深色 |
| `system`（系统任一） | `nautical` | 随系统 | `nautical` | 海图色板，自动涨落 |
| `dark` | `nautical` | `dark` | `nautical` | 午夜海图深色 |

---

## 4. 强调色（5 档）

| key | 设置页标签 | 浅色 `--accent` | 深色 `--accent` | 说明 |
| --- | --- | --- | --- | --- |
| `brass` | 黄铜 | `#9A7330` | `#D2AA6B` | 兜底色（`data-accent` 缺省时命中 `:root:not([data-accent])`）；首帧缺省值 |
| `blue` | 系统蓝 | `#007AFF` | `#4A9BFF` | |
| `chart` | 海图蓝 | `#2B7FA8` | `#70B9DC` | |
| `green` | 航标绿 | `#1F9D63` | `#4ECA90` | **用户默认**（`DEFAULT_PREFS.uiAccent`） |
| `graphite` | 石墨 | `#3A3A3C` | `#C0C8D0` | |

每档同时给出 `--accent-hover`、`--accent-ink`（按钮上的对比字色：浅色白字 / 深色深字，绿色与石墨深色反转为深字）、`--accent-soft`（13%~22% 透明柔底）；设置页色点另用 `--swatch-*` 预览（随 `data-theme` 自动切换，零 JS 监听）。

**移动端的关键取舍**：PC 端 `tokens.css` 末尾有 `:root[data-skin="…"][data-theme][data-accent]`（0,4,0）覆写十套固定诗境的原配主色，会压过后文 5 档强调色（0,3,0），导致移动端除 `nautical` 外切换强调色全部无效。移动端**移除了该覆写段**（`tokens.css` 行 1076–1081 有注释说明），改为「5 档强调色在全部 11 套诗境下都生效」。若要恢复固定诗境自带主色，需从 PC 端拷回该段，并接受强调色在固定诗境下失效。

---

## 5. 字号档位（4 档）

| `fontScale` | 标签 | `--fs` | `data-font` |
| --- | --- | --- | --- |
| `sm` | 小 | 0.875 | `sm` |
| `md` | 正常 | 1 | `md` |
| `lg` | 大 | 1.125 | `lg` |
| `xl` | 超大 | 1.25 | `xl` |

- 定义两处：`src/app-types.ts` 的 `FONT_SCALE_FACTOR / FONT_SCALE_LABEL`，与 `src/styles/app.css` 的 `html[data-font="…"] { --fs: … }`（必须同步）。
- 约定：**所有内联字号**写成 `fontSize: 'calc(13px * var(--fs))'` 这种形式，不要再写死 px。当前组件、页签与 `App.tsx` 中共 283 处、`mobile.css` 中 11 处 `calc(… * var(--fs))`（按行统计 `var(--fs)` 出现行，覆盖 SettingsSheet、ReviewTab、KnowledgeTab 等主要界面）；`--fs` 同时作用于祖先继承的根字号（`html { font-size: calc(14px * var(--fs)) }`）。
- 合法值校验在 `storage/db.ts` 的 `normalizeFontScale`：非法或缺失一律回 `md`（旧版本偏好无该字段时安全降级）。

---

## 6. CSS 体系：四个文件、一套变量、四层作用域

### 6.1 加载顺序

`src/main.tsx` 依次 `import`：

1. `styles/base-shared.css`（606 行）—— 入口聚合文件：`@import "tailwindcss"` → `@import "./tokens.css"`；再写 `@custom-variant dark`、`@layer base`（`* { box-sizing }`、根节点背景/字体、`::selection` 用 `color-mix`）、`@layer components`（`.ap-ease` `.ap-din` `.ap-contour-bg` `.ap-lg` `.ap-lg-field/.ap-lg-lens/.ap-lg-thick` `.ap-glass-float` `.ap-selection-bubble` `.ap-glass-modal` `.ap-card` 等共享玻璃控件）与无障碍媒体查询。
2. `styles/mobile.css`（505 行）—— 移动端专用：`@layer base` 锁死 `html/body/#mobile-root` 高度与 `overflow: hidden`；`@layer components` 写 `.m-glass-bar` 浮动胶囊底栏 `.m-floating-tabbar`、`.m-scroll`、`.m-md-prose` 整套 Markdown 阅读排版（标题/引用/表格/代码块/任务列表/高亮 `.hljs-*`）；文件末尾在 `@layer` 之外补安全区与悬浮按钮补偿（避免被 Tailwind v4 utilities 的 `padding` 覆盖）。
3. `styles/app.css`（194 行）—— 非 `@layer` 兜底与移动端细节：隐藏滚动条、`@keyframes apPulse / apSheetUp / apFadeIn`、禁止整页橡皮筋、iOS 输入控件强制 16px 防自动缩放、拖拽幽灵/插入线动画、同步旋转、**四档 `--fs`**、目录树 `grid-template-rows 0fr→1fr` 展开动画、`prefers-reduced-motion` 降级。
4. `styles/tokens.css`（1,506 行）—— 由 `base-shared.css` 第二行引入（在 Tailwind 之后、`@layer` 规则之前展开）。全部设计令牌都在这里。

### 6.2 层叠优先级（`tokens.css` 内）

| 选择器 | 权重 | 作用 |
| --- | --- | --- |
| `:root, :root[data-theme="light"]` | (0,1,0)/(0,2,0) | 浅色「海图白」默认令牌（`--canvas #E9F0F1` 等） |
| `:root[data-theme="dark"]` | (0,2,0) | 深色「午夜海图」令牌（`--canvas #151E26`，五级明度阶梯 + 冰青高光） |
| `:root[data-theme][data-accent="…"]` | (0,3,0) | 5 档强调色四变量；`brass` 另含 `:root:not([data-accent])` 兜底 |
| `:root[data-skin="lapis"]` … `[data-skin="pure-print"]`（共 10 套，**不含 nautical**） | (0,2,0) | 单一固定色板：约 52 个变量（画布/表面/线/玻璃/文字/强调/代码卡/源码编辑色），直接覆盖 `--canvas` 等 |
| `:root[data-vibrancy="solid"][data-theme]` / `[data-skin]` | (0,3,0) | 实色表面兜底（PC / 浏览器环境）；移动端未设置 `data-vibrancy`，仅文档保留 |
| `@media (prefers-reduced-transparency: reduce)` | 后置 (0,2,0) | 开启「减少透明度」时把玻璃令牌退化为实色并令 `--lg-blur: none` |
| `@media (prefers-reduced-motion: reduce)` | 后置规则 | 关掉 `.ap-*` 的动画/过渡（`app.css`、`base-shared.css` 各一段） |

> 因为固定皮肤的块只有 (0,2,0) 且颜色值直写，它们同时压过浅/深两套底色的对应变量——所以选固定皮肤后 `data-theme` 仍会被写入（用于文字、代码块等由 `data-theme` 驱动的语义色和暗态判断），但视觉主色板来自皮肤块。
>
> `data-vibrancy` 是 PC 端（macOS sidebar / Win11 mica / Windows 10 实色）的属性，移动端代码从不设置；`tokens.css` 与 `base-shared.css` 里相关的 `html[data-vibrancy="native"]` 透明规则属共享样式残留，不影响移动端。

### 6.3 令牌分组（`tokens.css` 浅色 / 深色两份对称定义）

- **核心表面**：`--canvas` `--surface` `--paper` `--line` `--hover` `--sel` `--contour-color`；
- **液态玻璃 G1–G3**：`--glass` `--side-tint` `--field` `--lens` `--thick` `--paper-glass`，以及 `--lg-blur` `--lg-hi` `--lg-spec` `--lg-top` `--lg-edge` `--lg-shadow` `--field-shadow` `--paper-shadow`；
- **语义别名**：`--bg-canvas` `--bg-shell` `--bg-header-glass` `--bg-sidebar` `--bg-column` `--bg-card` `--bg-card-solid` `--bg-card-hover` `--bg-elevated` `--bg-subtle` `--bg-subtle-hover` `--bg-muted`；`--hairline` `--hairline-soft` `--glass-specular` `--glass-blur-md` `--glass-blur-lg`；
- **文字与 Toast**：`--text-1…4`、`--toast-bg` `--toast-fg`；
- **状态色**：`--status-red / orange / green / sky / gray` 及 `-soft`、`--status-red-line`；
- **阴影分级**：`--shadow-shell`（浅色 `none`）`--shadow-card` `--shadow-nav-active` `--shadow-float` `--shadow-modal` `--seg-active-bg` `--seg-active-shadow` `--backdrop-mask` `--sticky-specular`；
- **桌面便签 6 色纸张**：每色 5 个变量（`-bg -bar -border -dot -accent`）× 黄/蓝/绿/粉/紫/石墨 = 30 项（移动端随手记卡片与 PC 便签色对齐）；
- **围栏代码块**：`--code-card-bg` `--code-card-header` `--code-card-border` `--code-fg` `--code-comment/keyword/string/number/function/type/variable/operator` `--code-add-bg` `--code-del-bg`；
- **源码编辑器语义**：`--src-fg/heading/muted/punct/gutter/keyword/string/number/code/url/comment` `--src-bar-bg`；
- **设置页色点**：`--swatch-brass/blue/chart/green/graphite`。

### 6.4 视觉语言要点（写新样式时照这个来）

- **深海 · 液态玻璃**：玻璃 = `backdrop-filter`（`--lg-blur`）+ 顶部高光 `--lg-top` + 指针镜面径向高光（`.ap-lg::before`，`--mx/--my/--lg-spec`）+ 140° 折射渐变描边（`.ap-lg::after`，用 `mask-composite: exclude` 只露 1px 边）。
- **等深线底纹**：`.ap-contour-bg::before` 用 `--contour-mask`（内联 SVG data URI，900×900 平铺）+ `--contour-color`（浅 7% / 深 8.5%），零运行时计算。
- **卡片不用 `backdrop-filter`**：长列表用 `.ap-card` 实色表面（`--card-grad` + `--card-bd` + `--card-hi` + `--card-sh`），保障滚动 60fps；浮层（`.ap-glass-float` `.ap-glass-modal`）才用玻璃。
- **立体卡片（v1.9.0）**：`.ap-card` 走 `--card-grad / --card-bd / --card-hi + --card-sh`；抽屉加重投影 `.ap-lg.ap-lg-thick`（亮色另给一套暖褐投影）；FAB 加强（暗色三层投影 + 内高光，亮色换暖褐投影）；设置分组 `.m-igroup` 与方形圆角图标按钮 `.m-iconbtn` 复用同一组令牌，按压缩到 `--card-sh-press`。
- **浅色静止无阴影**：`--shadow-shell/--shadow-card` 在浅色为 `none`，只有浮层与弹窗带阴影；深色卡片仅极弱顶沿微光。
- **淡墨留白（`pure-print`）特殊处理**：`html[data-skin="pure-print"] .ap-lg` 去阴影、去高光/描边伪元素，改 1px 实线框，模拟墨水屏。
- **动态类名**：`.ap-ease`（统一过渡时长与曲线）、`.ap-din`（DIN 数字，用于日期/计数/时间）、`.ap-pulse`（同步中脉冲）、`.ap-sheet-in` / `.ap-fade-in`（抽屉与遮罩入场）、`.ap-sonar-ring`（点击声呐环）、`.ap-dir-collapse(+-open)`（目录树展开）。
- **禁止整页回弹**：`html, body { overscroll-behavior-y: none }`，仅 `.m-scroll` 内部滚动（`contain`）；`#mobile-root` 走 `height: 100%; overflow: hidden`。

---

## 7. 统计口径（v1.9.0 实测）

| 口径 | 数值 | 说明 |
| --- | --- | --- |
| `tokens.css` 行数 | 1,545 | `wc -l` |
| `tokens.css` 变量声明条数 | **1,164** | 按行匹配 `^\s*(--[\w-]+)\s*:` 计数（同一变量在浅/深/皮肤块中重复声明各计 1 条） |
| `tokens.css` 唯一变量名 | **148** | 去重后的 `--name` 个数（v1.9.0 新增 6 个立体卡片令牌：`--card-grad/--card-hi/--card-sh/--card-sh-press/--card-sh-sm/--card-bd`） |
| `app.css` | 5 条声明 / 1 个唯一名 | `--fs` 五处（默认 + 四档） |
| `base-shared.css` | 3 条声明 / 1 个唯一名 | `--lg-bg`（`.ap-lg-field/.ap-lg-lens/.ap-lg-thick`） |
| `mobile.css` | 0 条 | — |
| **四文件合计** | **1,172 条声明 / 150 个唯一变量名** | 旧文档里的「1,027 个自定义属性」已过时，以本表为准 |

> **v1.9.1 调淡**：`--card-sh`（浅 `0.04/0.06/0.10` 三层、深 `0.18/0.22/0.30`）、`--card-sh-press`、`--card-sh-sm`（浅 `0.04/0.07`、深 `0.16/0.20`）整体减淡，`--card-hi` 内高光与 `--card-bd` 透明度同步收敛；知识库行不再使用 `.m-frow`，恢复 v1.8.0 的单张分组卡片内平铺行。
>
> **立体卡片令牌（v1.9.0）**：`--card-grad`（`color-mix()` 从 `--surface/--canvas` 派生的渐变纸面，不写死海图色，11 套诗境自动适配）、`--card-hi`（顶部内高光 + 底部内暗边）、`--card-sh` / `--card-sh-press` / `--card-sh-sm`（三级外投影，按压切 press）、`--card-bd`（卡片描边）。浅深两套分别写在 `:root, :root[data-theme="light"]` 与 `:root[data-theme="dark"]`；`pure-print` 皮肤在文件末显式覆盖为 `--card-grad: var(--surface)` 且阴影全 `none`（保留墨水屏平面观感）。

> 新增令牌时：浅色写进 `:root, :root[data-theme="light"]`，深色写进 `:root[data-theme="dark"]`，固定皮肤需要差异时再写进各自的 `:root[data-skin="…"]` 块；新增变量后重算本表并同步 `FEATURES.md` §11。

---

## 8. 首帧防闪白与状态栏

1. `index.html` 第 2 行写死兜底属性：`<html lang="zh-CN" data-skin="frost-night" data-theme="dark" data-accent="green" data-font="md">`，对应默认偏好 `system·frost-night·green·md` 在「系统深色」下的首帧结果；`<meta name="theme-color" content="#212630">` 对应 `frost-night` 画布色。
2. 首帧脚本读 `anchor_mobile_prefs_v1`：解析失败进 `catch`，回落 `frost-night / dark / green / md`；字段类型或枚举不合法时各自回落（`skin → frost-night`、`theme → system`、`accent → green`、`font → md`）。
3. 首帧脚本与 `poeticThemes.ts` 保持同一套 `resolveEffectivePolarity / resolveEffectiveSkin` 规则（含「固定极性冲突回落 `nautical`」）。
4. Vue/React 挂载后 `applyPrefsToRoot` 再写一次，并**以计算后的 `--canvas` 覆盖 `meta[name="theme-color"]`**（iOS Safari 状态栏 / PWA 顶部条随深浅与皮肤变色）。注意 `meta` 只在 `document.querySelector` 命中时更新；`vite.config.ts` 的 PWA manifest 里 `theme_color: '#9A7330'`、`background_color: '#0E0E14'` 是安装图标/启动画面的静态值，不随偏好变化。
5. 同时 `main.tsx` 在模块加载最前面做 API 补丁与 CSS 能力闸门（见 §9），保证首帧脚本在极旧内核上也能把 `<html>` 属性写上、并让诊断页可读（诊断页全部内联样式，不依赖 `tokens.css`）。

### 8.1 与首帧相关的其他启动脚本（简述）

- **sharecode 记忆**：读 URL 的 `sharecode` 写 `localStorage['anchor_sharecode_v1']`；并给 `link[rel~="apple-touch-icon"]` 等图标 URL 拼上 `sharecode=`，避免 iOS 抓图标被网关 403 退回成自动生成的「锚」字图标。
- **`data-font` 与 `lang`**：`data-font` 由首帧脚本与 `applyPrefsToRoot` 写；`lang` 由 `applyPoeticAppearanceToRoot` 写（`zh → zh-CN`、`en → en`）。

---

## 9. 旧内核兼容兜底

锚点用 Tailwind v4 产物，依赖 `@layer`（Chromium ≥ 99）与 `color-mix()`（Chromium ≥ 111）；两者任一缺失整份样式会失效导致白屏。`index.html` 的 ES5 脚本承担三件事：

1. **最小 API 补丁**（只补缺失项，不改现代行为）：`Object.hasOwn`、`String.prototype.replaceAll`、`Array.prototype.at`、`String.prototype.at`、`crypto.randomUUID`（用 `getRandomValues` 生成 v4）、`structuredClone`（JSON 降级，仅兜底）、`Promise.withResolvers`。被补的 API 名字记入诊断信息「已补丁的缺失 API」。
2. **CSS 能力探测**：`typeof CSSLayerBlockRule !== 'undefined'` 且 `CSS.supports('color','color-mix(in srgb, red, blue)')`；不满足则 `window.__anchorCompatBlocked = true`，`main.tsx` 读到后跳过 React 挂载。
3. **三类诊断页**（内联样式、深色底 `#0E0E14`、可一键复制诊断信息 + 重新加载）：
   - `webview`「当前系统 WebView 版本过低」：含三步解决指引；
   - `error`「锚点启动时出错」：捕获启动期脚本错误、同源入口脚本加载失败、未处理 Promise 拒绝（仅 `__anchorBooted` 为假时）；
   - `timeout`「锚点启动超时」：10 秒看门狗，既未挂载也未拦截时兜底展示。
   诊断信息包含：问题类型、时间、User-Agent、Android 版本、Chrome/WebView 内核版本、两项 CSS 能力、已补丁 API、错误详情与堆栈。

> 改首帧脚本时保持 **ES5 语法**（不能出现箭头函数、`const/let`、模板字符串），并且它必须位于所有业务 `<script type="module">` 之前同步执行。

---

## 10. 常见改动怎么做

| 想做的事 | 步骤 |
| --- | --- |
| **新增一套皮肤** | ① `domain/types.ts`：`PoeticSkinId` 加联合成员 + `isPoeticSkinId` 加分支；② `domain/poeticThemes.ts`：`POETIC_THEMES` 加完整预设（含 `canvasBg*` `surfaceBg*` `accent` `exportPalette` `typography` `thumb`）并放在正确分组顺序；③ `styles/tokens.css`：加 `:root[data-skin="<id>"]` 块（约 52 个变量）、`prefers-reduced-transparency` 块内对应渐变实色、需要特殊质感时加针对规则（参考 `pure-print`）；④ 若极性不是 `light`，改 `index.html` 首帧脚本的 `skinPolarity` 判断与 `poeticThemes.test.ts`；⑤ 更新 [FEATURES.md](./FEATURES.md) §11 与本表 §3.1；⑥ `npx tsc --noEmit` + `npx vitest run`。 |
| **新增强调色** | ① `domain/types.ts`：`AccentColor` + `isAccentColor`；② `styles/tokens.css`：浅/深两组 `[data-accent="<id>"]` 四变量 + 两个 `--swatch-<id>`；③ `SettingsSheet.tsx` 的 `ACCENTS` 数组；④ 若改了默认值同步 `DEFAULT_PREFS.uiAccent`（并考虑 `PREFS_VERSION` 迁移）。 |
| **改默认外观** | 改 `storage/db.ts` 的 `DEFAULT_PREFS`，并同步：`index.html` 的 `<html data-*>` 兜底属性与脚本内默认值、`prefsVersion` 是否要 +1 及迁移规则、`docs/THEMING.md` §1/§3.1。 |
| **调整视觉令牌** | 只改 `styles/tokens.css`（不要在各组件里写 hex）；玻璃/等深线等质感改动还要看 `base-shared.css`；改完在浅色 + 深色 + 至少一套固定皮肤 + `pure-print` + 减少透明度下各看一遍。 |
| **改字号缩放** | 同时改 `app-types.ts` 的 `FONT_SCALE_FACTOR` 与 `styles/app.css` 的 `html[data-font]`；新界面字号统一写 `calc(Npx * var(--fs))`。 |
| **加诊断信息项** | `index.html` 的 `collectInfo()`（保持 ES5）；若涉及新能力探测，同步 `docs/DEPLOYMENT.md` §9 的排错表。 |

---

## 11. 自检清单（改主题相关代码后）

- [ ] 浅色 / 深色 / 自动 三态在 `frost-night`、`nautical`、任一固定浅色皮肤下都立即生效；
- [ ] 固定皮肤 + 相反深浅时回落 `nautical` 海图色板，且设置页提示文案正确；
- [ ] 5 档强调色在全部 11 套皮肤下都生效（移动端已移除固定皮肤主色覆写）；
- [ ] 4 档字号下主要界面无溢出、无截断（长标题单行省略、底栏安全区正常）；
- [ ] 冷启动首帧无闪白，状态栏底色与画布一致（`meta theme-color` 已更新）；
- [ ] 开启「减少透明度」「减少动态效果」系统设置后界面可读、无玻璃模糊与多余动画；
- [ ] `index.html` 首帧脚本仍是 ES5，且与 `poeticThemes.ts` 的极性/回落规则一致；
- [ ] `npx tsc --noEmit`、`npx vitest run`（`poeticThemes.test.ts` 5 例）通过；
- [ ] 改了预设或变量统计时，已同步 `docs/THEMING.md` §3.1 / §7 与 `docs/FEATURES.md` §11。
