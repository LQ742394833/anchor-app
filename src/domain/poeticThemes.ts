import {
  DEFAULT_POETIC_SKIN,
  isAccentColor,
  normalizePoeticSkinId,
  type Lang,
  type PoeticSkinId,
  type ThemeMode,
} from './types';

/** 诗境主题在导出与知识库阅读层使用的标题装饰变体 */
export type PoeticHeadingVariant =
  | 'underline'
  | 'centered-short-bar'
  | 'banner'
  | 'centered-plain'
  | 'double-rule'
  | 'classic-frame'
  | 'minimal';

/** 诗境主题二级标题装饰变体 */
export type PoeticH2Variant =
  | 'underline'
  | 'left-fade'
  | 'hash-prefix'
  | 'left-bar-underline'
  | 'inline-red-underline'
  | 'plain'
  | 'left-bar'
  | 'brackets';

/** 诗境主题引用块装饰变体 */
export type PoeticQuoteVariant = 'soft-left' | 'theorem-box' | 'top-bottom-rule' | 'plain-line';

/** 诗境主题表格排版变体 */
export type PoeticTableVariant = 'default' | 'banner-header' | 'three-line' | 'no-vertical' | 'plain';

/** 单套古典诗境的完整元数据与导出排版规格（单一数据源） */
export interface PoeticThemePreset {
  id: PoeticSkinId;
  nameZh: string;
  nameEn: string;
  groupZh: string;
  groupEn: string;
  taglineZh: string;
  taglineEn: string;
  poemZh: string;
  poemEn: string;
  /** 底层明暗极性：仅海月潮生支持随系统/浅/深动态切换，其余十套固定固有极性 */
  polarity: 'dynamic' | 'light' | 'dark';
  /** 画布底色（浅/固定态），用于设置预览卡与首帧防闪烁底色 */
  canvasBg: string;
  /** 暗态画布底色（仅海月潮生暗态或满船星河使用） */
  canvasBgDark: string;
  /** 卡片/纸面底色 */
  surfaceBg: string;
  /** 暗态卡片/纸面底色 */
  surfaceBgDark: string;
  /** 主题代表主色 */
  accent: string;
  /** 主按钮对比文字色 */
  accentInk: string;
  /** 主题柔和浅底色 */
  accentSoft: string;
  /** 五色提示块语义色（与 tokens.css 的 --md-callout-* 保持一致） */
  callout: { note: string; tip: string; important: string; warning: string; caution: string };
  /** 主题正文与导出色板（固定诗境直接生效；海月潮生由当前浅/深与系统强调色动态计算） */
  exportPalette: {
    text1: string;
    text2: string;
    text3: string;
    border: string;
    subtleBg: string;
    linkColor: string;
    markBg: string;
    inlineCodeBg: string;
    inlineCodeFg: string;
    quoteBg: string;
    quoteBar: string;
    quoteBorder?: string;
    thBg: string;
    thFg: string;
    zebraBg: string;
    codeBg: string;
    codeHeaderBg: string;
    codeBorder: string;
    codeFg: string;
    codeComment: string;
    codeKeyword: string;
    codeString: string;
    codeNumber: string;
    codeFunction: string;
    codeType: string;
    codeVar: string;
  };
  /** 知识库阅读与导出层排版结构变体 */
  typography: {
    headingSerif: boolean;
    bodySerif: boolean;
    justifyBody?: boolean;
    lineHeight: number;
    paperRadius: number;
    h1Variant: PoeticHeadingVariant;
    h2Variant: PoeticH2Variant;
    quoteVariant: PoeticQuoteVariant;
    tableVariant: PoeticTableVariant;
    /** 加粗深墨色（宋体粗细差小，仅衬线诗境设置） */
    strongColor?: string;
    noFillPrint?: boolean;
  };
  /** 微缩卡片预览特征参数（供设置画廊与导出预览顶栏复用） */
  thumb: {
    bg: string;
    h1Bg: string;
    h1Bar: string;
    h1CenterShort?: string;
    h1Text: string;
    quoteBg: string;
    quoteBar: string;
    text: string;
  };
}

/** 全部十一套古典诗境定稿清单（按高频工作流与四大板块有序排列） */
export const POETIC_THEMES: readonly PoeticThemePreset[] = [
  {
    id: 'nautical',
    nameZh: '海月潮生',
    nameEn: 'Tidal Moon',
    groupZh: '原生基准',
    groupEn: 'Native',
    taglineZh: '锚点默认，随昼夜浅深自动涨落',
    taglineEn: 'Anchor native theme, adapts to light & dark',
    poemZh: '「春江潮水连海平，海上明月共潮生」—— 张若虚《春江花月夜》',
    poemEn: '“The bright moon rises above the sea, born with the rising tide.”',
    polarity: 'dynamic',
    canvasBg: '#E3ECEE',
    canvasBgDark: '#151E26',
    surfaceBg: '#F6F9F9',
    surfaceBgDark: '#1F2A35',
    accent: '#8C6829',
    accentInk: '#FFFFFF',
    accentSoft: 'rgba(140, 104, 41, 0.13)',
    callout: { note: '#2B7FA8', tip: '#1F9D63', important: '#6E5BB8', warning: '#B7791F', caution: '#D43F3C' },
    exportPalette: {
      text1: '#0F232B',
      text2: '#4A616A',
      text3: '#596D75',
      border: '#D3DEE0',
      subtleBg: 'rgba(15, 35, 43, 0.045)',
      linkColor: '#8C6829',
      markBg: 'rgba(183, 121, 31, 0.18)',
      inlineCodeBg: 'rgba(15, 35, 43, 0.065)',
      inlineCodeFg: '#0F232B',
      quoteBg: 'rgba(15, 35, 43, 0.045)',
      quoteBar: '#8C6829',
      thBg: 'rgba(15, 35, 43, 0.045)',
      thFg: '#4A616A',
      zebraBg: 'rgba(15, 35, 43, 0.02)',
      codeBg: '#EDF2F3',
      codeHeaderBg: 'rgba(15, 35, 43, 0.038)',
      codeBorder: '#D3DEE0',
      codeFg: '#132B35',
      codeComment: '#768B94',
      codeKeyword: '#8C6829',
      codeString: '#1B8754',
      codeNumber: '#A66D19',
      codeFunction: '#236E94',
      codeType: '#2B7FA8',
      codeVar: '#C83E3B',
    },
    typography: {
      headingSerif: false,
      bodySerif: false,
      lineHeight: 1.82,
      paperRadius: 16,
      h1Variant: 'underline',
      h2Variant: 'underline',
      quoteVariant: 'soft-left',
      tableVariant: 'default',
    },
    thumb: {
      bg: '#F6F9F9',
      h1Bg: 'transparent',
      h1Bar: '1.5px solid #D3DEE0',
      h1Text: '#0F232B',
      quoteBg: '#F2F6F7',
      quoteBar: '#8C6829',
      text: '#4A616A',
    },
  },
  {
    id: 'lapis',
    nameZh: '雨过天青',
    nameEn: 'Celadon Sky',
    groupZh: '研发技术',
    groupEn: 'Tech',
    taglineZh: '澄澈天青，衬线标题技术长文',
    taglineEn: 'Celadon blue accents with serif titles for deep technical docs',
    poemZh: '「雨过天青云破处，这般颜色做将来」—— 宋代汝窑御批名句',
    poemEn: '“The clear celadon sky revealed where rain clouds part.”',
    polarity: 'light',
    canvasBg: '#DFE9F5',
    canvasBgDark: '#DFE9F5',
    surfaceBg: '#F5F8FC',
    surfaceBgDark: '#F5F8FC',
    accent: '#4870AC',
    accentInk: '#FFFFFF',
    accentSoft: 'rgba(72, 112, 172, 0.14)',
    callout: { note: '#1F7F8C', tip: '#2E8A5C', important: '#4870AC', warning: '#B7791F', caution: '#C84B4B' },
    exportPalette: {
      text1: '#1F3144',
      text2: '#54667A',
      text3: '#576A7E',
      border: '#DCE5F0',
      subtleBg: '#E9EEF6',
      linkColor: '#3B66A8',
      markBg: 'rgba(72, 112, 172, 0.16)',
      inlineCodeBg: 'rgba(31, 49, 68, 0.065)',
      inlineCodeFg: '#1F3144',
      quoteBg: '#E9EEF6',
      quoteBar: '#4870AC',
      thBg: '#E2E9F3',
      thFg: '#344E73',
      zebraBg: '#F1F5FA',
      codeBg: '#EBF0F7',
      codeHeaderBg: 'rgba(72, 112, 172, 0.05)',
      codeBorder: '#DCE5F0',
      codeFg: '#263648',
      codeComment: '#8A99AD',
      codeKeyword: '#385D96',
      codeString: '#2A7E62',
      codeNumber: '#9A6721',
      codeFunction: '#5C4D9A',
      codeType: '#2B7FA8',
      codeVar: '#C84B4B',
    },
    typography: {
      headingSerif: true,
      bodySerif: false,
      lineHeight: 1.84,
      paperRadius: 14,
      h1Variant: 'centered-short-bar',
      h2Variant: 'left-fade',
      quoteVariant: 'soft-left',
      tableVariant: 'default',
    },
    thumb: {
      bg: '#F5F8FC',
      h1Bg: 'transparent',
      h1Bar: 'none',
      h1CenterShort: '#4870AC',
      h1Text: '#26436C',
      quoteBg: '#E9EEF6',
      quoteBar: '#4870AC',
      text: '#54667A',
    },
  },
  {
    id: 'bamboo',
    nameZh: '茂林修竹',
    nameEn: 'Bamboo Grove',
    groupZh: '研发技术',
    groupEn: 'Tech',
    taglineZh: '翠竹章节，开源手册与幽石代码',
    taglineEn: 'Crisp bamboo green headings with slate dark code panels',
    poemZh: '「此地有崇山峻岭，茂林修竹，清流激湍」—— 王羲之《兰亭集序》',
    poemEn: '“Lofty peaks, lush groves, and slender bamboo beside clear streams.”',
    polarity: 'light',
    canvasBg: '#DFECE6',
    canvasBgDark: '#DFECE6',
    surfaceBg: '#F5F9F6',
    surfaceBgDark: '#F5F9F6',
    accent: '#23805A',
    accentInk: '#FFFFFF',
    accentSoft: 'rgba(35, 128, 90, 0.14)',
    callout: { note: '#2B7FA8', tip: '#23805A', important: '#6B5BA8', warning: '#B7791F', caution: '#C84B4B' },
    exportPalette: {
      text1: '#1D322B',
      text2: '#49635A',
      text3: '#566E65',
      border: '#E2E8F0',
      subtleBg: '#EEF4F0',
      linkColor: '#23805A',
      markBg: 'rgba(35, 128, 90, 0.16)',
      inlineCodeBg: 'rgba(29, 50, 43, 0.065)',
      inlineCodeFg: '#1D322B',
      quoteBg: '#E6F1EB',
      quoteBar: '#23805A',
      thBg: '#E4EFEA',
      thFg: '#1D322B',
      zebraBg: '#F0F6F2',
      codeBg: '#1E293B',
      codeHeaderBg: 'rgba(255, 255, 255, 0.05)',
      codeBorder: '#0F172A',
      codeFg: '#E2E8F0',
      codeComment: '#7C8EA3',
      codeKeyword: '#6EE7B7',
      codeString: '#FCD34D',
      codeNumber: '#F9A8D4',
      codeFunction: '#7DD3FC',
      codeType: '#93C5FD',
      codeVar: '#FCA5A5',
    },
    typography: {
      headingSerif: false,
      bodySerif: false,
      lineHeight: 1.84,
      paperRadius: 14,
      h1Variant: 'underline',
      h2Variant: 'hash-prefix',
      quoteVariant: 'soft-left',
      tableVariant: 'default',
    },
    thumb: {
      bg: '#F5F9F6',
      h1Bg: 'transparent',
      h1Bar: '1px solid #E2E8F0',
      h1Text: '#1D322B',
      quoteBg: '#E6F1EB',
      quoteBar: '#23805A',
      text: '#49635A',
    },
  },
  {
    id: 'briefing',
    nameZh: '云帆沧海',
    nameEn: 'Ocean Sail',
    groupZh: '汇报出版',
    groupEn: 'Briefing',
    taglineZh: '沧海横幅，周报复盘与立项简报',
    taglineEn: 'Deep navy banner header & executive tables for reviews',
    poemZh: '「长风破浪会有时，直挂云帆济沧海」—— 李白《行路难》',
    poemEn: '“Hoist the cloud-white sails and cross the boundless deep sea.”',
    polarity: 'light',
    canvasBg: '#E3EBF4',
    canvasBgDark: '#E3EBF4',
    surfaceBg: '#FAFBFD',
    surfaceBgDark: '#FAFBFD',
    accent: '#1A365D',
    accentInk: '#FFFFFF',
    accentSoft: 'rgba(26, 54, 93, 0.13)',
    callout: { note: '#1F7F8C', tip: '#2E8A5C', important: '#1A365D', warning: '#B7791F', caution: '#C84B4B' },
    exportPalette: {
      text1: '#1A202C',
      text2: '#4A5568',
      text3: '#5C6A7E',
      border: '#CBD5E1',
      subtleBg: '#EDEFF3',
      linkColor: '#1E4E8C',
      markBg: 'rgba(236, 201, 75, 0.32)',
      inlineCodeBg: 'rgba(26, 32, 44, 0.065)',
      inlineCodeFg: '#1A202C',
      quoteBg: '#EDEFF3',
      quoteBar: '#1A365D',
      thBg: '#1A365D',
      thFg: '#FFFFFF',
      zebraBg: '#F3F5F8',
      codeBg: '#EFF1F5',
      codeHeaderBg: 'rgba(26, 54, 93, 0.045)',
      codeBorder: '#CBD5E1',
      codeFg: '#1E293B',
      codeComment: '#64748B',
      codeKeyword: '#1A365D',
      codeString: '#15803D',
      codeNumber: '#B45309',
      codeFunction: '#0369A1',
      codeType: '#1D4ED8',
      codeVar: '#B91C1C',
    },
    typography: {
      headingSerif: false,
      bodySerif: false,
      lineHeight: 1.82,
      paperRadius: 10,
      h1Variant: 'banner',
      h2Variant: 'left-bar-underline',
      quoteVariant: 'soft-left',
      tableVariant: 'banner-header',
    },
    thumb: {
      bg: '#FAFBFD',
      h1Bg: '#1A365D',
      h1Bar: 'none',
      h1Text: '#FFFFFF',
      quoteBg: '#F1F5F9',
      quoteBar: '#1A365D',
      text: '#4A5568',
    },
  },
  {
    id: 'column',
    nameZh: '红炉点雪',
    nameEn: 'Crimson Snow',
    groupZh: '汇报出版',
    groupEn: 'Column',
    taglineZh: '红黑映雪，科技锐评与公众号推文',
    taglineEn: 'Crisp crimson accents & charcoal code blocks for articles',
    poemZh: '「一点红炉雪自消」—— 宋诗禅林诗学意象，喻文思犀利通透',
    poemEn: '“A snowflake touching a crimson hearth — sharp and lucid.”',
    polarity: 'light',
    canvasBg: '#EFEFF2',
    canvasBgDark: '#EFEFF2',
    surfaceBg: '#FFFFFF',
    surfaceBgDark: '#FFFFFF',
    accent: '#D7191A',
    accentInk: '#FFFFFF',
    accentSoft: 'rgba(215, 25, 26, 0.12)',
    callout: { note: '#3A3A3C', tip: '#1F7A6B', important: '#1C1C1E', warning: '#B7791F', caution: '#D7191A' },
    exportPalette: {
      text1: '#222222',
      text2: '#555555',
      text3: '#6C6C73',
      border: '#E6E6E8',
      subtleBg: '#F7F7F8',
      linkColor: '#D7191A',
      markBg: 'rgba(215, 25, 26, 0.12)',
      inlineCodeBg: 'rgba(34, 34, 34, 0.065)',
      inlineCodeFg: '#222222',
      quoteBg: '#F8F8F9',
      quoteBar: '#D7191A',
      thBg: '#FAFAFB',
      thFg: '#222222',
      zebraBg: '#FCFCFD',
      codeBg: '#23272E',
      codeHeaderBg: 'rgba(255, 255, 255, 0.05)',
      codeBorder: '#1E2227',
      codeFg: '#ABB2BF',
      codeComment: '#7A8392',
      codeKeyword: '#E06C75',
      codeString: '#98C379',
      codeNumber: '#D19A66',
      codeFunction: '#61AFEF',
      codeType: '#E5C07B',
      codeVar: '#F07178',
    },
    typography: {
      headingSerif: false,
      bodySerif: false,
      lineHeight: 1.84,
      paperRadius: 14,
      h1Variant: 'centered-short-bar',
      h2Variant: 'inline-red-underline',
      quoteVariant: 'soft-left',
      tableVariant: 'default',
    },
    thumb: {
      bg: '#FFFFFF',
      h1Bg: 'transparent',
      h1Bar: 'none',
      h1CenterShort: '#D7191A',
      h1Text: '#222222',
      quoteBg: '#F8F8F9',
      quoteBar: '#D7191A',
      text: '#555555',
    },
  },
  {
    id: 'academic',
    nameZh: '方塘一鉴',
    nameEn: 'Mirror Pond',
    groupZh: '汇报出版',
    groupEn: 'Academic',
    taglineZh: '治学穷理，学术三线表与白皮书',
    taglineEn: 'Serif typesetting, theorem callouts & three-line tables',
    poemZh: '「半亩方塘一鉴开，天光云影共徘徊」—— 朱熹《观书有感》',
    poemEn: '“A square pond opens like a clear mirror, reflecting sky and clouds.”',
    polarity: 'light',
    canvasBg: '#EAE9E3',
    canvasBgDark: '#EAE9E3',
    surfaceBg: '#FAF8F2',
    surfaceBgDark: '#FAF8F2',
    accent: '#1E4E8C',
    accentInk: '#FFFFFF',
    accentSoft: 'rgba(30, 78, 140, 0.13)',
    callout: { note: '#1F7F8C', tip: '#2E7D55', important: '#1E4E8C', warning: '#9A6700', caution: '#B3261E' },
    exportPalette: {
      text1: '#141414',
      text2: '#454545',
      text3: '#65696E',
      border: '#D6D6D0',
      subtleBg: '#EDEEEC',
      linkColor: '#1E4E8C',
      markBg: 'rgba(30, 78, 140, 0.14)',
      inlineCodeBg: 'rgba(20, 20, 20, 0.06)',
      inlineCodeFg: '#141414',
      quoteBg: '#EDEEEC',
      quoteBar: '#1E4E8C',
      quoteBorder: '#C9D8E8',
      thBg: 'transparent',
      thFg: '#111111',
      zebraBg: 'transparent',
      codeBg: '#F1EFE9',
      codeHeaderBg: 'rgba(30, 78, 140, 0.04)',
      codeBorder: '#D0D7DE',
      codeFg: '#1F2328',
      codeComment: '#6E7781',
      codeKeyword: '#1E4E8C',
      codeString: '#1A6B41',
      codeNumber: '#9A6700',
      codeFunction: '#6639BA',
      codeType: '#0550AE',
      codeVar: '#CF222E',
    },
    typography: {
      headingSerif: true,
      bodySerif: true,
      justifyBody: true,
      lineHeight: 1.86,
      paperRadius: 6,
      h1Variant: 'centered-plain',
      h2Variant: 'plain',
      quoteVariant: 'theorem-box',
      tableVariant: 'three-line',
      strongColor: '#0F2F57',
    },
    thumb: {
      bg: '#FAF8F2',
      h1Bg: 'transparent',
      h1Bar: 'none',
      h1CenterShort: 'transparent',
      h1Text: '#141414',
      quoteBg: '#EDEEEC',
      quoteBar: '#1E4E8C',
      text: '#454545',
    },
  },
  {
    id: 'flexoki',
    nameZh: '晴窗日暖',
    nameEn: 'Sunny Window',
    groupZh: '纸墨人文',
    groupEn: 'Paper & Ink',
    taglineZh: '暖阳映纸，印刷油墨护眼长读',
    taglineEn: 'Warm analog paper & ink palette for eye-friendly reading',
    poemZh: '「矮纸斜行闲作草，晴窗细乳戏分茶」—— 陆游《临安春雨初霁》',
    poemEn: '“Warm sunlight on quiet paper beside a bright window.”',
    polarity: 'light',
    canvasBg: '#EFECE0',
    canvasBgDark: '#EFECE0',
    surfaceBg: '#FFFCF0',
    surfaceBgDark: '#FFFCF0',
    accent: '#BC5215',
    accentInk: '#FFFCF0',
    accentSoft: 'rgba(188, 82, 21, 0.14)',
    callout: { note: '#205EA6', tip: '#66800B', important: '#5E409D', warning: '#AD8301', caution: '#AF3029' },
    exportPalette: {
      text1: '#100F0F',
      text2: '#575653',
      text3: '#6C6A66',
      border: '#E6E4D9',
      subtleBg: '#F2F0E5',
      linkColor: '#24837B',
      markBg: 'rgba(208, 162, 21, 0.25)',
      inlineCodeBg: 'rgba(16, 15, 15, 0.065)',
      inlineCodeFg: '#100F0F',
      quoteBg: '#F6F4E9',
      quoteBar: 'rgba(188, 82, 21, 0.4)',
      thBg: '#F2F0E5',
      thFg: '#403E3C',
      zebraBg: 'rgba(16, 15, 15, 0.018)',
      codeBg: '#F2F0E5',
      codeHeaderBg: 'rgba(16, 15, 15, 0.035)',
      codeBorder: '#E6E4D9',
      codeFg: '#1C1B1A',
      codeComment: '#878580',
      codeKeyword: '#AF3029',
      codeString: '#66800B',
      codeNumber: '#AD8301',
      codeFunction: '#205EA6',
      codeType: '#24837B',
      codeVar: '#BC5215',
    },
    typography: {
      headingSerif: false,
      bodySerif: false,
      lineHeight: 1.92,
      paperRadius: 14,
      h1Variant: 'underline',
      h2Variant: 'plain',
      quoteVariant: 'soft-left',
      tableVariant: 'default',
    },
    thumb: {
      bg: '#FFFCF0',
      h1Bg: 'transparent',
      h1Bar: '1px solid #E6E4D9',
      h1Text: '#100F0F',
      quoteBg: '#F2F0E5',
      quoteBar: '#BC5215',
      text: '#575653',
    },
  },
  {
    id: 'newsprint',
    nameZh: '秋水文章',
    nameEn: 'Autumn Prose',
    groupZh: '纸墨人文',
    groupEn: 'Editorial',
    taglineZh: '亚麻米纸，双线报头人文评论',
    taglineEn: 'Editorial linen paper with double-rule masthead typography',
    poemZh: '「春风大雅能容物，秋水文章不染尘」—— 明清书斋名联',
    poemEn: '“Prose as limpid as autumn water, untouched by dust.”',
    polarity: 'light',
    canvasBg: '#E7E1D6',
    canvasBgDark: '#E7E1D6',
    surfaceBg: '#F8F5EE',
    surfaceBgDark: '#F8F5EE',
    accent: '#8F3529',
    accentInk: '#F8F5EE',
    accentSoft: 'rgba(143, 53, 41, 0.14)',
    callout: { note: '#2D597B', tip: '#3D6B48', important: '#5C4D7D', warning: '#9A6324', caution: '#8F3529' },
    exportPalette: {
      text1: '#262320',
      text2: '#59524C',
      text3: '#6A635C',
      border: '#DDD5C7',
      subtleBg: '#F0EBE1',
      linkColor: '#822E23',
      markBg: 'rgba(143, 53, 41, 0.15)',
      inlineCodeBg: 'rgba(38, 35, 32, 0.065)',
      inlineCodeFg: '#262320',
      quoteBg: '#F1ECE2',
      quoteBar: '#8F3529',
      quoteBorder: '#C6B8A6',
      thBg: '#ECE6DA',
      thFg: '#262320',
      zebraBg: 'rgba(38, 35, 32, 0.015)',
      codeBg: '#EFE9DE',
      codeHeaderBg: 'rgba(38, 35, 32, 0.04)',
      codeBorder: '#D9CFC0',
      codeFg: '#2A2522',
      codeComment: '#877C72',
      codeKeyword: '#8F3529',
      codeString: '#3D6B48',
      codeNumber: '#9A6324',
      codeFunction: '#2D597B',
      codeType: '#5C4D7D',
      codeVar: '#A8382B',
    },
    typography: {
      headingSerif: true,
      bodySerif: true,
      lineHeight: 1.9,
      paperRadius: 6,
      h1Variant: 'double-rule',
      h2Variant: 'left-bar',
      quoteVariant: 'top-bottom-rule',
      tableVariant: 'no-vertical',
      strongColor: '#5E2219',
    },
    thumb: {
      bg: '#F8F5EE',
      h1Bg: 'transparent',
      h1Bar: '3px double #8F3529',
      h1Text: '#262320',
      quoteBg: '#F0EBE1',
      quoteBar: '#8F3529',
      text: '#59524C',
    },
  },
  {
    id: 'xuan',
    nameZh: '松烟点绛',
    nameEn: 'Pine Cinnabar',
    groupZh: '纸墨人文',
    groupEn: 'Classic',
    taglineZh: '古籍熟宣，朱砂书栏诗词札记',
    taglineEn: 'Aged Xuan paper, pine-soot ink & cinnabar section marks',
    poemZh: '「松烟入墨，朱砂点绛」—— 古典笔墨意象叠合宋词词牌《点绛唇》',
    poemEn: '“Pine-soot ink on aged Xuan paper, accented in cinnabar.”',
    polarity: 'light',
    canvasBg: '#E4D9C5',
    canvasBgDark: '#E4D9C5',
    surfaceBg: '#F5ECDC',
    surfaceBgDark: '#F5ECDC',
    accent: '#B83B2E',
    accentInk: '#F5ECDC',
    accentSoft: 'rgba(184, 59, 46, 0.14)',
    callout: { note: '#3E5A78', tip: '#3A6947', important: '#6A4C7B', warning: '#9A6324', caution: '#B83B2E' },
    exportPalette: {
      text1: '#2C2521',
      text2: '#5C5048',
      text3: '#695D54',
      border: '#DBCBB2',
      subtleBg: '#EDE2CE',
      linkColor: '#9A3328',
      markBg: 'rgba(184, 59, 46, 0.16)',
      inlineCodeBg: 'rgba(44, 37, 33, 0.065)',
      inlineCodeFg: '#2C2521',
      quoteBg: '#EDE2CF',
      quoteBar: '#B83B2E',
      thBg: '#E9DEC8',
      thFg: '#2C2521',
      zebraBg: 'rgba(44, 37, 33, 0.018)',
      codeBg: '#EBE0CA',
      codeHeaderBg: 'rgba(44, 37, 33, 0.045)',
      codeBorder: '#D5C4A8',
      codeFg: '#2C2521',
      codeComment: '#8A7D70',
      codeKeyword: '#B83B2E',
      codeString: '#3A6947',
      codeNumber: '#9A6324',
      codeFunction: '#35587A',
      codeType: '#6A4C7B',
      codeVar: '#B83B2E',
    },
    typography: {
      headingSerif: true,
      bodySerif: true,
      lineHeight: 1.94,
      paperRadius: 8,
      h1Variant: 'classic-frame',
      h2Variant: 'brackets',
      quoteVariant: 'soft-left',
      tableVariant: 'default',
      strongColor: '#1F1916',
    },
    thumb: {
      bg: '#F5ECDC',
      h1Bg: 'transparent',
      h1Bar: '1.5px solid #C5B397',
      h1Text: '#2C2521',
      quoteBg: '#EDE2CF',
      quoteBar: '#B83B2E',
      text: '#5C5048',
    },
  },
  {
    id: 'frost-night',
    nameZh: '满船星河',
    nameEn: 'Starlit Boat',
    groupZh: '夜读打印',
    groupEn: 'Night',
    taglineZh: '深岩夜色，星河冰青深夜长读',
    taglineEn: 'Arctic slate dark theme with frost-cyan night accents',
    poemZh: '「醉后不知天在水，满船清梦压星河」—— 唐温如《题龙阳县青草湖》',
    poemEn: '“A boat laden with clear dreams, resting upon a river of stars.”',
    polarity: 'dark',
    canvasBg: '#212630',
    canvasBgDark: '#212630',
    surfaceBg: '#2E3440',
    surfaceBgDark: '#2E3440',
    accent: '#88C0D0',
    accentInk: '#1C212B',
    accentSoft: 'rgba(136, 192, 208, 0.18)',
    callout: { note: '#81A1C1', tip: '#A3BE8C', important: '#B48EAD', warning: '#EBCB8B', caution: '#BF616A' },
    exportPalette: {
      text1: '#ECEFF4',
      text2: '#D8DEE9',
      text3: '#93A0B4',
      border: '#3B4252',
      subtleBg: '#262B36',
      linkColor: '#88C0D0',
      markBg: 'rgba(235, 203, 139, 0.25)',
      inlineCodeBg: 'rgba(236, 239, 244, 0.09)',
      inlineCodeFg: '#ECEFF4',
      quoteBg: '#252A34',
      quoteBar: '#88C0D0',
      thBg: '#3B4252',
      thFg: '#ECEFF4',
      zebraBg: 'rgba(255, 255, 255, 0.025)',
      codeBg: '#1E222A',
      codeHeaderBg: 'rgba(216, 222, 233, 0.05)',
      codeBorder: '#3B4252',
      codeFg: '#D8DEE9',
      codeComment: '#7B88A1',
      codeKeyword: '#81A1C1',
      codeString: '#A3BE8C',
      codeNumber: '#EBCB8B',
      codeFunction: '#88C0D0',
      codeType: '#8FBCBB',
      codeVar: '#BF616A',
    },
    typography: {
      headingSerif: false,
      bodySerif: false,
      lineHeight: 1.84,
      paperRadius: 14,
      h1Variant: 'underline',
      h2Variant: 'left-bar',
      quoteVariant: 'soft-left',
      tableVariant: 'default',
    },
    thumb: {
      bg: '#2E3440',
      h1Bg: 'transparent',
      h1Bar: '1px solid #434C5E',
      h1Text: '#ECEFF4',
      quoteBg: '#252A34',
      quoteBar: '#88C0D0',
      text: '#D8DEE9',
    },
  },
  {
    id: 'pure-print',
    nameZh: '淡墨留白',
    nameEn: 'Pale Ink',
    groupZh: '夜读打印',
    groupEn: 'Print',
    taglineZh: '不施粉黛，淡墨细线打印省墨',
    taglineEn: 'Ink-saving e-paper minimalism with zero background fills',
    poemZh: '「朵朵花开淡墨痕，不要人夸好颜色」—— 王冕《墨梅》',
    poemEn: '“Each blossom traced in pale ink, leaving pure clarity behind.”',
    polarity: 'light',
    canvasBg: '#F4F4F4',
    canvasBgDark: '#F4F4F4',
    surfaceBg: '#FFFFFF',
    surfaceBgDark: '#FFFFFF',
    accent: '#141414',
    accentInk: '#FFFFFF',
    accentSoft: 'rgba(0, 0, 0, 0.09)',
    callout: { note: '#141414', tip: '#141414', important: '#141414', warning: '#141414', caution: '#141414' },
    exportPalette: {
      text1: '#000000',
      text2: '#333333',
      text3: '#666666',
      border: '#CCCCCC',
      subtleBg: 'transparent',
      linkColor: '#111111',
      markBg: 'transparent',
      inlineCodeBg: 'transparent',
      inlineCodeFg: '#000000',
      quoteBg: 'transparent',
      quoteBar: '#888888',
      thBg: 'transparent',
      thFg: '#000000',
      zebraBg: 'transparent',
      codeBg: 'transparent',
      codeHeaderBg: 'transparent',
      codeBorder: '#BBBBBB',
      codeFg: '#111111',
      codeComment: '#666666',
      codeKeyword: '#000000',
      codeString: '#222222',
      codeNumber: '#111111',
      codeFunction: '#000000',
      codeType: '#222222',
      codeVar: '#111111',
    },
    typography: {
      headingSerif: false,
      bodySerif: false,
      lineHeight: 1.84,
      paperRadius: 4,
      h1Variant: 'minimal',
      h2Variant: 'plain',
      quoteVariant: 'plain-line',
      tableVariant: 'plain',
      noFillPrint: true,
    },
    thumb: {
      bg: '#FFFFFF',
      h1Bg: 'transparent',
      h1Bar: '1px solid #CCCCCC',
      h1Text: '#000000',
      quoteBg: '#FFFFFF',
      quoteBar: '#888888',
      text: '#333333',
    },
  },
] as const;

const POETIC_THEME_MAP: Record<PoeticSkinId, PoeticThemePreset> = POETIC_THEMES.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<PoeticSkinId, PoeticThemePreset>,
);

/** 根据诗境标识获取完整主题预设（非法值安全回落至原生「海月潮生」） */
export function getPoeticThemePreset(skin: unknown): PoeticThemePreset {
  return POETIC_THEME_MAP[normalizePoeticSkinId(skin)];
}

/** 获取指定诗境的当前语言显示名称 */
export function getPoeticThemeName(skin: unknown, lang: Lang): string {
  const preset = getPoeticThemePreset(skin);
  return lang === 'en' ? preset.nameEn : preset.nameZh;
}

/**
 * 解析当前生效的底层明暗极性（`light` 或 `dark`）：
 * 仅原生「海月潮生」跟随 `themeMode`（含系统深浅），其余十套古典诗境严格使用各自固有极性（D1）。
 */
export function resolveEffectivePolarity(
  uiSkin: unknown,
  themeMode: ThemeMode,
  prefersDark: boolean,
): 'light' | 'dark' {
  const skin = normalizePoeticSkinId(uiSkin);
  const preset = POETIC_THEME_MAP[skin];
  // 移动端约定：用户显式选择的浅 / 深永远优先于诗境固有极性（PC 端十套固定诗境只有单一纸墨色板，
  // 因此 PC 端先判预设极性；移动端此处改为浅 / 深优先，配合 tokens.css 中仅对动态诗境设原配色板，
  // 使「浅色 / 深色 / 自动」三态在任意诗境下都可切换且立即生效）。
  if (themeMode === 'dark') {
    return 'dark';
  }
  if (themeMode === 'light') {
    return 'light';
  }
  // 自动（跟随系统）：固定极性的诗境维持自身固有极性，只有动态诗境（海月潮生）随系统变化
  if (preset.polarity === 'dark') {
    return 'dark';
  }
  if (preset.polarity === 'light') {
    return 'light';
  }
  return prefersDark ? 'dark' : 'light';
}

/**
 * 计算最终生效的皮肤：用户显式选了与诗境固定极性相反的深浅（例如满船星河固定深色，却选「浅色」）时，
 * 回落为通用「海月潮生」色板（data-skin 不写固定皮肤），由 data-theme 驱动浅 / 深配色；
 * 诗境偏好本身（prefs.uiSkin）不变，切回「自动」或匹配的深浅时自动恢复原皮肤。
 */
export function resolveEffectiveSkin(
  uiSkin: unknown,
  polarity: 'light' | 'dark',
): PoeticSkinId {
  const skin = normalizePoeticSkinId(uiSkin);
  const preset = POETIC_THEME_MAP[skin];
  if (preset.polarity === 'light' && polarity === 'dark') {
    return 'nautical';
  }
  if (preset.polarity === 'dark' && polarity === 'light') {
    return 'nautical';
  }
  return skin;
}

/** 计算给定诗境与明暗极性下的首帧画布实色底（供实色模式防冷启动闪白） */
export function getPoeticCanvasBg(uiSkin: unknown, polarity: 'light' | 'dark'): string {
  const preset = getPoeticThemePreset(uiSkin);
  if (polarity === 'dark') {
    return preset.canvasBgDark;
  }
  return preset.canvasBg;
}

/**
 * 统一将诗境皮肤、底层明暗极性、系统强调色与语言挂载至文档根节点（双属性正交：data-theme + data-skin）。
 * 返回最终生效的底层极性，供调用方按需同步本地图标或图表引擎。
 */
export function applyPoeticAppearanceToRoot(
  root: HTMLElement,
  opts: {
    uiSkin?: unknown;
    theme: ThemeMode;
    uiAccent?: unknown;
    lang?: Lang;
    prefersDark?: boolean;
  },
): 'light' | 'dark' {
  const skin = normalizePoeticSkinId(opts.uiSkin ?? DEFAULT_POETIC_SKIN);
  const prefersDark =
    typeof opts.prefersDark === 'boolean'
      ? opts.prefersDark
      : typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-color-scheme: dark)').matches;
  const resolved = resolveEffectivePolarity(skin, opts.theme, prefersDark);
  const effectiveSkin = resolveEffectiveSkin(skin, resolved);

  root.dataset.skin = effectiveSkin;
  root.dataset.theme = resolved;
  if (isAccentColor(opts.uiAccent)) {
    root.dataset.accent = opts.uiAccent;
  } else if (!root.dataset.accent) {
    root.dataset.accent = 'brass';
  }
  if (opts.lang) {
    root.lang = opts.lang === 'en' ? 'en' : 'zh-CN';
  }
  return resolved;
}
