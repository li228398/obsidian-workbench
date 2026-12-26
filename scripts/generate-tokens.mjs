// M0-1 第三步：生成主令牌与别名段（像素零变化）
// 原则：这一版只做「旧名 → 新令牌」的按值接线，不改任何像素；
// 语义重命名（同一语义槽统一取值）留到 M2 分模块改造时逐条过目。
// 覆盖：间距 / 圆角 / 字号 / 行高 / 图标 / 层级 / 动效
// 暂不覆盖：颜色（125 个取值需设计裁决）、阴影（三套语言需选一套）
// 用法（新仓根）：node scripts/generate-tokens.mjs

import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const raw = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'tokens', 'tokens-raw.json'), 'utf8'));
const GLOBAL_PREFIX = /^--(vc|hb|ds|hd)-/;

// 主令牌：名字写死，值写死，脚本只负责接线
const SCALES = {
  space: {
    label: '间距',
    tokens: [
      ['--wb-hair-1', '1px'], ['--wb-hair-2', '2px'], ['--wb-sp-1', '4px'], ['--wb-hair-6', '6px'],
      ['--wb-sp-2', '8px'], ['--wb-hair-10', '10px'], ['--wb-sp-3', '12px'],
      ['--wb-hair-14', '14px'], ['--wb-sp-4', '16px'], ['--wb-sp-5', '20px'],
      ['--wb-sp-6', '24px'], ['--wb-sp-7', '32px'],
    ],
  },
  // 节奏感（2026-12-26 用户设计原则）：大间距（卡片/分区之间）明显大于小间距（卡片/分区内部）。
  // 卡片间 20、分区间 24，卡内 12、卡内细项 8；跨层级至少保持约 1.5–2 倍差，避免列表失去分组感。
  rhythm: {
    label: '间距节奏',
    tokens: [
      ['--wb-rhythm-tight', 'var(--wb-sp-2)'],
      ['--wb-rhythm-inner', 'var(--wb-sp-3)'],
      ['--wb-rhythm-gap', 'var(--wb-sp-5)'],
      ['--wb-rhythm-section', 'var(--wb-sp-6)'],
    ],
  },
  radius: {
    label: '圆角',
    tokens: [
      ['--wb-r-hit', '2px'], ['--wb-r-1', '4px'], ['--wb-r-chip', '6px'],
      ['--wb-r-2', '8px'], ['--wb-r-10', '10px'], ['--wb-r-3', '12px'],
      ['--wb-r-xl', '16px'], ['--wb-r-pill', '999px'],
    ],
  },
  'control-height': {
    label: '控件高度',
    tokens: [
      ['--wb-btn-h-sm', '28px'], ['--wb-btn-h-md', '32px'],
      ['--wb-btn-h-lg', '36px'], ['--wb-btn-h-touch', '40px'],
    ],
  },
  'font-size': {
    label: '字号',
    tokens: [
      ['--wb-fs-10', '10px'], ['--wb-fs-11', '11px'], ['--wb-fs-12', '12px'],
      ['--wb-fs-13', '13px'], ['--wb-fs-14', '14px'], ['--wb-fs-15', '15px'],
      ['--wb-fs-16', '16px'], ['--wb-fs-17', '17px'], ['--wb-fs-18', '18px'],
      ['--wb-fs-20', '20px'], ['--wb-fs-24', '24px'],
    ],
  },
  leading: {
    label: '行高',
    tokens: [['--wb-lh-tight', '1.35'], ['--wb-lh-ui', '1.5'], ['--wb-lh-reading', '1.75']],
  },
  // 字体族（设计基线 §1）：标题 / 文章名走插件自带 WB Serif SC；数字 / 日期 / 行号走 WB Mono；
  // 正文永远系统无衬线。字体文件由 core/ui/font-loader.ts 注入，失败自动落到回退栈。
  'font-family': {
    label: '字体族',
    tokens: [
      ['--wb-f-sans', '-apple-system, "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", system-ui, sans-serif'],
      ['--wb-f-serif', '"WB Serif SC", "Source Han Serif SC", "Noto Serif SC", "Songti SC", Georgia, serif'],
      ['--wb-f-mono', '"WB Mono", "JetBrains Mono", ui-monospace, Consolas, monospace'],
    ],
  },
  icon: {
    label: '图标',
    tokens: [['--wb-ico-12', '12px'], ['--wb-ico-13', '13px'], ['--wb-ico-16', '16px'], ['--wb-ico-24', '24px']],
  },
  z: {
    label: '层级',
    tokens: [['--wb-z-dropdown', '1000'], ['--wb-z-tooltip', '1001'], ['--wb-z-modal', '9999']],
  },
  motion: {
    label: '动效',
    tokens: [['--wb-dur-fast', '0.15s ease'], ['--wb-dur-normal', '0.2s ease'], ['--wb-dur-slow', '0.3s ease'], ['--wb-ease', 'cubic-bezier(0.2, 0.7, 0.3, 1)']],
  },
  // P2-1（2026-12-26）多前缀设计系统收敛第一批：按钮/表单控件状态令牌。
  // 禁用透明度、焦点环颜色此前在 vc-/hb-/hdd-/fov- 各前缀里各写各的裸值，这里收敛为唯一状态口径：
  // disabled 一律 0.45（此前 0.35/0.38/0.45/0.5/0.55/0.6 六档并存）；焦点环统一吃品牌强调深色（季节可感知）。
  state: {
    label: '状态',
    tokens: [['--wb-o-disabled', '0.45'], ['--wb-focus-ring-color', 'var(--wb-c-accent-deep)']],
  },
};

// 语义槽：颜色与阴影。取值只从三份现有 CSS 里取，不新造色值。
// 主题派生的用 Obsidian 变量（不需要暗色覆盖）；品牌色抄 03 的季节蓝；状态色抄低饱和的那一份。
const SLOTS_LIGHT = [
  ['--wb-c-ink', 'var(--text-normal)'],
  ['--wb-c-ink-2', 'var(--text-muted)'],
  ['--wb-c-ink-3', 'var(--text-faint)'],
  ['--wb-c-line', 'var(--background-modifier-border)'],
  ['--wb-c-paper', 'var(--background-primary)'],
  ['--wb-c-surface', 'var(--background-secondary)'],
  ['--wb-c-accent', '#6B8CA8'],
  ['--wb-c-accent-deep', '#4F7490'],
  ['--wb-c-accent-wash', '#7FA0BB'],
  ['--wb-c-ice', '#6FA8A0'],
  ['--wb-c-flame', '#C2603A'],
  ['--wb-c-flower', '#C77E93'],
  ['--wb-c-danger', '#b4534b'],
  ['--wb-c-success', '#3f7d59'],
  ['--wb-c-warn', '#B96A31'],
  ['--wb-c-amber', '#9A6E10'],
  // P4 三模块色卡（2026-12-13 按用户口径修订）
  // 统一暖纸底；三模块色只做「按钮 / 圆点 / 浅底」这种小面积强调，不做大面积染色。
  // 01 暖纸偏米黄、02 高亮偏琥珀、03 大纲偏靛蓝；diff 红绿沿用低饱和 --vc-mark-*，不换。
  // 暖纸底取自 legacy 02 --hb-color-paper #fdfcf7（三个插件里最接近「纸」的一档）。
  ['--wb-c-paper-warm', '#FDFCF7'],
  ['--wb-mod-changelog', '#BFA36A'],
  ['--wb-mod-knowledge', '#C4873A'],
  ['--wb-mod-outline', '#4F628C'],
  ['--wb-elev-line', '1px solid color-mix(in srgb, var(--background-modifier-border) 62%, transparent)'],
  ['--wb-elev-1', '0 1px 2px color-mix(in srgb, #263E50 7%, transparent), 0 6px 16px -12px color-mix(in srgb, #263E50 30%, transparent)'],
  ['--wb-elev-2', '0 2px 6px color-mix(in srgb, #263E50 10%, transparent), 0 20px 44px -22px color-mix(in srgb, #263E50 40%, transparent)'],
];
const SLOTS_DARK = [
  ['--wb-c-accent', '#8FAEC4'],
  ['--wb-c-accent-deep', '#B3C9D8'],
  ['--wb-c-accent-wash', '#A2BCCE'],
  ['--wb-c-ice', '#93C2BB'],
  ['--wb-c-flame', '#E08A5E'],
  ['--wb-c-flower', '#DDA0B4'],
  ['--wb-c-amber', '#D9B45A'],
  // 三模块色卡暗色：同色系提亮，深底上要看得见（与 --wb-c-accent 的处理一致）；暖纸底转深棕纸
  ['--wb-c-paper-warm', '#26221D'],
  ['--wb-mod-changelog', '#D8C08C'],
  ['--wb-mod-knowledge', '#DDA45E'],
  ['--wb-mod-outline', '#8FA0C4'],
  ['--wb-elev-line', '1px solid color-mix(in srgb, #ffffff 12%, transparent)'],
  ['--wb-elev-1', '0 1px 2px rgba(0, 0, 0, 0.40), 0 8px 20px -14px rgba(0, 0, 0, 0.60)'],
  ['--wb-elev-2', '0 2px 8px rgba(0, 0, 0, 0.45), 0 24px 48px -24px rgba(0, 0, 0, 0.70)'],
];

// 颜色槽接线白名单：只接「单次定义、且值与目标槽完全等价」的旧名
const COLOR_ALIASES = [
  ['--hd-ink', '--wb-c-ink'],
  ['--ds-c-ink', '--wb-c-ink'],
  ['--hd-muted', '--wb-c-ink-2'],
  ['--ds-c-ink-2', '--wb-c-ink-2'],
  ['--hd-blue', '--wb-c-accent'],
  ['--ds-c-accent', '--wb-c-accent'],
  ['--hd-blue-deep', '--wb-c-accent-deep'],
  ['--ds-c-accent-deep', '--wb-c-accent-deep'],
];

function category(name, value = '') {
  const n = name.toLowerCase();
  const v = String(value).toLowerCase();
  if (/(^|-)shadow/.test(n)) return 'shadow';
  if (/(^|-)(fw|font-weight)/.test(n)) return 'weight';
  if (/(font-family|serif|sans|cursive|font-ui|font-reading|font-display|font-num|head-font|font-mono)/.test(n)) return 'family';
  if (/(^|-)(lh|line-height)/.test(n)) return 'leading';
  if (/(^|-)(ico|icon)/.test(n)) return /^color-mix|^#|^rgb|^hsl/.test(v) ? 'color' : 'icon';
  if (/(^|-)(fs|font-size|font)(-|$)/.test(n)) return 'font-size';
  if (/(^|-)(r|radius)(-|$)/.test(n)) return 'radius';
  if (/(^|-)(sp|space|spacing|gap|pad|padding|margin|inset|px|py|mx|my)(-|$)/.test(n)) return 'space';
  if (/(^|-)z(-|$)/.test(n)) return 'z';
  if (/(duration|delay|ease|cubic|transition)/.test(n)) return 'motion';
  if (/(^|-)color|(^|-)c-|-bg$|(ink|paper|line|border|blue|ice|gold|wash|deep|mute|text)/.test(n)) return 'color';
  if (/^#|^rgb|^hsl|^color-mix/.test(v)) return 'color';
  return 'other';
}

const byName = new Map(raw.tokens.map((t) => [t.name, t]));

// 解析 var() 链，拿到最终字面值
function resolveValue(name, depth = 0) {
  if (depth > 8) return null;
  const t = byName.get(name);
  if (!t) return null;
  const v = t.value.trim();
  const m = /^var\(\s*(--[a-zA-Z0-9-_]+)\s*(?:,\s*([^)]*))?\)$/.exec(v);
  if (!m) return v;
  const inner = resolveValue(m[1], depth + 1);
  if (inner) return inner;
  return m[2] ? m[2].trim() : null;
}

const canonicalByValue = new Map(); // `${cat}|${value}` -> token
for (const [cat, spec] of Object.entries(SCALES)) {
  for (const [name, value] of spec.tokens) canonicalByValue.set(`${cat}|${value}`, name);
}

const aliases = []; // { old, cat, value, target }
const unmapped = []; // 同类但值不在刻度上，保持原样
const contextual = []; // 在主题/媒体查询里被重定义过，接线会锁死暗色或窄屏，暂不接
for (const t of raw.tokens) {
  if (!GLOBAL_PREFIX.test(t.name)) continue;
  const cat = category(t.name, t.value);
  if (!SCALES[cat]) continue;
  const value = resolveValue(t.name);
  const target = value ? canonicalByValue.get(`${cat}|${value}`) : null;
  if (t.declCount > 1) {
    contextual.push({ old: t.name, cat, value, declCount: t.declCount, values: t.values });
    continue;
  }
  if (target) aliases.push({ old: t.name, cat, value, target });
  else unmapped.push({ old: t.name, cat, value });
}

// 自检：别名不能指向自己、不能重复 target + 同名
const seen = new Set();
for (const a of aliases) {
  if (a.old === a.target) continue;
  const key = a.old;
  if (seen.has(key)) throw new Error('别名重复：' + key);
  seen.add(key);
}

const order = Object.keys(SCALES);
const L = [];
L.push('/* 工作台设计令牌 · M0-1 自动生成，勿手改（改 scripts/generate-tokens.mjs 后重跑） */');
L.push('/* 主令牌为唯一真源；别名段是旧三插件名字到主令牌的接线，像素零变化，第二个大版本再删。 */');
L.push('');
L.push(':root {');
for (const cat of order) {
  const spec = SCALES[cat];
  L.push(`  /* ${spec.label} */`);
  for (const [name, value] of spec.tokens) L.push(`  ${name}: ${value};`);
  L.push('');
}
L.push('  /* 阴影：取 03 的调色系（#263E50），两档；第三档待设计补 */');
for (const [name, value] of SLOTS_LIGHT.filter(([n]) => n.startsWith('--wb-elev'))) L.push(`  ${name}: ${value};`);
L.push('}');
L.push('');
// 血案（与下面 --vc-amber 同因，2026-12-16 真机实测）：颜色槽的 var(--text-normal) 等
// 是 Obsidian 定义在 body 上的主题变量；只写 :root 时在 <html> 上解析失败 → 继承下去变成
// 空值 → 消费方 background/border 整块静默失效（卡片透明、无边框）。必须 :root, body 双写。
L.push('/* 颜色槽（主题派生：跟随 Obsidian 变量）。必须 :root, body 双写：主题变量在 body 上 */');
L.push(':root,');
L.push('body {');
for (const [name, value] of SLOTS_LIGHT.filter(([n]) => n.startsWith('--wb-c-'))) L.push(`  ${name}: ${value};`);
L.push('}');
L.push('');
L.push('/* 暗色：只覆盖品牌色与阴影，主题派生槽继续跟 Obsidian */');
L.push('body.theme-dark {');
for (const [name, value] of SLOTS_DARK) L.push(`  ${name}: ${value};`);
L.push('}');
L.push('');
// 六风格令牌 v2（2026-12-19 · 用户拍板 · 真源《季节主题风格-六风格唯一真源-20261219》v2）：
//   - 三绿铁律：春青碧 #5E8C7C（偏蓝凉）/ 夏鼠尾草黄绿 #6E844F（偏黄暖）/ 长夏苍翠深绿 #3E6B52（正绿浓）——
//     色相 + 明度双重错开，一眼分得开；长夏由旧「暖金 #A58B3E」转为苍翠深绿。
//   - 六风格都用复合色：paper（纸）/ raised（浮起）/ ink（墨）/ ink2（次墨）/ accent（主强调）
//     / deep（强调深）/ wash（强调浅）/ accent2（次强调）/ aux（辅助点睛）/ line（线）。
//   - 70% 中性：颜色槽 --wb-c-accent* / --wb-c-paper-warm 仍只做点睛（48+25 处既有消费方沿用，不改类名）；
//     纸墨新槽统一挂 --wb-season-*（语义令牌，供视图层精修逐步消费），暗色同色系提亮 + 纸底压深、不是反相。
// daily（日报）= 模态工具层：中性灰 + 唯一点睛 #C46A3A（accent2 槽，仅警告关键数字 ≤5%）。
const SEASON_SLOTS = {
  spring: {
    label: '春 · 青碧烟雨',
    main: { accent: '#5E8C7C', deep: '#47705F', wash: '#D7E8E0', paper: '#F4F3EF', raised: '#FBFAF7', ink: '#272A28', ink2: '#6D716E', accent2: '#E7B7B0', aux: '#A9C9D0', line: '#E1E0DA' },
    dark: { accent: '#7FB3A3', deep: '#A6CCBF', wash: '#2C4640', paper: '#1B1C1B', raised: '#222423', ink: '#ECEDEB', ink2: '#A2A4A2', accent2: '#C98F88', aux: '#6F9298', line: '#343635' },
  },
  summer: {
    label: '夏 · 鼠尾草黄绿',
    main: { accent: '#6E844F', deep: '#586B3F', wash: '#DFE5C4', paper: '#F5F3EE', raised: '#FCFAF6', ink: '#2B2B27', ink2: '#74726C', accent2: '#B56743', aux: '#93B7BC', line: '#E2DED6' },
    dark: { accent: '#93A96E', deep: '#B3C493', wash: '#3C4A2E', paper: '#1C1C1A', raised: '#242421', ink: '#ECEBE6', ink2: '#A3A29D', accent2: '#CF8A66', aux: '#6F9599', line: '#383734' },
  },
  changxia: {
    label: '长夏 · 苍翠深绿 · 浓荫时序',
    main: { accent: '#3E6B52', deep: '#2C523E', wash: '#CFE0D2', paper: '#F3F4F1', raised: '#FAFBF8', ink: '#252825', ink2: '#6B706C', accent2: '#A5B86A', aux: '#D8B25A', line: '#DEDFD9' },
    dark: { accent: '#6FA588', deep: '#94C0A8', wash: '#23382D', paper: '#1B1D1B', raised: '#232623', ink: '#E9ECE9', ink2: '#A0A4A1', accent2: '#BCCB84', aux: '#C9A85E', line: '#333634' },
  },
  autumn: {
    label: '秋 · 欧洲原野',
    main: { accent: '#A65A3A', deep: '#84452B', wash: '#EAD5C2', paper: '#F5F2EC', raised: '#FCF9F4', ink: '#2F2924', ink2: '#786F66', accent2: '#6E6B4E', aux: '#B98A86', line: '#E3DCD2' },
    dark: { accent: '#C98A66', deep: '#DBAF92', wash: '#4E3324', paper: '#1E1C1A', raised: '#262320', ink: '#EDE9E4', ink2: '#A6A09A', accent2: '#98956F', aux: '#C7A09C', line: '#393531' },
  },
  winter: {
    label: '冬 · 冰原雪松',
    main: { accent: '#3E6F8E', deep: '#2F566F', wash: '#D8E7EF', paper: '#F4F6F7', raised: '#FCFDFD', ink: '#22282D', ink2: '#6C757C', accent2: '#8EA8B6', aux: '#B85C43', line: '#DFE4E7' },
    dark: { accent: '#7BA6C0', deep: '#A3C3D6', wash: '#2A3D4C', paper: '#191C1E', raised: '#212527', ink: '#E9EDEF', ink2: '#9CA4A9', accent2: '#7F97A4', aux: '#D07E68', line: '#30363A' },
  },
  daily: {
    label: '日报 · 中性灰 + 唯一点睛（模态工具层）',
    main: { accent: '#6E7378', deep: '#4E5358', wash: '#B9BDC2', paper: '#F2F1EE', raised: '#FAF9F6', ink: '#1C1C1A', ink2: '#6B6A66', accent2: '#C46A3A', aux: '#B9BDC2', line: '#D8D5CF' },
    dark: { accent: '#A6ABB0', deep: '#C4C8CC', wash: '#3E4144', paper: '#1B1B1A', raised: '#232322', ink: '#ECEBE8', ink2: '#A0A09B', accent2: '#D4834F', aux: '#6E7175', line: '#3A3A38' },
  },
};
function emitSeasonBlock(key, spec, s) {
  L.push(`  --wb-c-accent: ${s.accent};`);
  L.push(`  --wb-c-accent-deep: ${s.deep};`);
  L.push(`  --wb-c-accent-wash: ${s.wash};`);
  L.push(`  --wb-c-paper-warm: ${s.paper};`);
  L.push(`  --wb-season-paper: ${s.paper};`);
  L.push(`  --wb-season-raised: ${s.raised};`);
  L.push(`  --wb-season-ink: ${s.ink};`);
  L.push(`  --wb-season-ink-2: ${s.ink2};`);
  L.push(`  --wb-season-accent: ${s.accent};`);
  L.push(`  --wb-season-accent-deep: ${s.deep};`);
  L.push(`  --wb-season-accent-wash: ${s.wash};`);
  L.push(`  --wb-season-accent-2: ${s.accent2};`);
  L.push(`  --wb-season-aux: ${s.aux};`);
  L.push(`  --wb-season-line: ${s.line};`);
  // P0-1（2026-12-17）：旧视图大量直接吃 Obsidian 的 --interactive-accent / --text-accent，
  // 在视图根挂 data-season 后同作用域覆盖这三槽，旧视图不改 CSS 也能跟随季节强调色。
  L.push(`  --interactive-accent: ${s.accent};`);
  L.push(`  --interactive-accent-hover: ${s.deep};`);
  L.push(`  --text-accent: ${s.accent};`);
}
L.push('/* 六风格主题 v2（三绿 + 复合色 + 70% 中性）：挂在任意视图根的 data-season 上，覆盖强调色与纸墨令牌 */');
for (const [key, spec] of Object.entries(SEASON_SLOTS)) {
  L.push(`/* ${spec.label} */`);
  L.push(`[data-season="${key}"] {`);
  emitSeasonBlock(key, spec, spec.main);
  L.push('}');
  L.push(`body.theme-dark [data-season="${key}"] {`);
  emitSeasonBlock(key, spec, spec.dark);
  L.push('}');
}
L.push('');
L.push('/* ── 别名段：旧名 → 主令牌 ── */');
// :root, body 双写：别名引用 var(--wb-c-*)（在 body 上才解析得出值），只写 :root 同样会静默失效
L.push(':root,');
L.push('body {');
const byCat = new Map();
for (const a of aliases) {
  if (a.old === a.target) continue;
  if (!byCat.has(a.cat)) byCat.set(a.cat, []);
  byCat.get(a.cat).push(a);
}
for (const cat of order) {
  const list = byCat.get(cat) || [];
  if (!list.length) continue;
  L.push(`  /* ${SCALES[cat].label}（${list.length}） */`);
  for (const a of list.sort((x, y) => x.old.localeCompare(y.old))) L.push(`  ${a.old}: var(${a.target});`);
  L.push('');
}
// 颜色槽接线：只接白名单里「单次定义」的旧名
const colorAliases = [];
for (const [old, target] of COLOR_ALIASES) {
  const t = byName.get(old);
  if (!t) { console.warn(`[跳过] 旧名不存在：${old}`); continue; }
  if (t.declCount > 1) { contextual.push({ old, cat: 'color', value: t.value, declCount: t.declCount, values: t.values }); continue; }
  colorAliases.push([old, target]);
  L.push(`  ${old}: var(${target});`);
}
// 消费方直接写 var(--vc-xxx) 的两条：主令牌里有语义等价物，接上就够，不必新增刻度
L.push('  --vc-shadow-2: var(--wb-elev-1);');
L.push('  --vc-focus: var(--wb-c-accent-deep);');
// M3-59：03 搬入样式里的「发丝级」尺寸别名 —— legacy 全局定义过 --ds-hair-*，
// 新仓主令牌只有 --wb-hair-*；缺别名会让 `padding: var(--ds-hair-2) …` 整条声明失效
// （CSS 变量未定义 = invalid at computed-value time，不报错、只是没间距）。
// 这三条原来只手写在 tokens.css 里，重生成会被抹掉，写进脚本才守得住。
L.push('  --ds-hair-1: var(--wb-hair-1);');
L.push('  --ds-hair-2: var(--wb-hair-2);');
L.push('  --ds-hair-6: var(--wb-hair-6);');
L.push('');
L.pop();
L.push('}');
L.push('');

/* 主题感知令牌：在亮/暗主题里各定义一次，上面「值→刻度」接线算法按上下文重定义跳过，
 * 但 01 的变更总览条（change-ruler.css）真的在消费它们，缺了 rgb() 里没有三元组 → 颜色整块失效。
 * 值是 legacy 01 `src/styles.css` L1054-1072 的原文，暗色同色系提亮（深底上要看得见）。
 * 只放当前真有消费方的三个：add / del / dup。frag 四色等 doc-dup-decor 的样式批一起接。 */
L.push('/* 变更标记三色（RGB 三元组，任意 alpha 复用；暗色提亮）*/');
L.push(':root {');
L.push('  --vc-mark-add-rgb: 46, 160, 67;');
L.push('  --vc-mark-del-rgb: 248, 81, 73;');
L.push('  --vc-mark-dup-rgb: 224, 168, 0;');
L.push('}');
L.push('body.theme-dark {');
L.push('  --vc-mark-add-rgb: 63, 185, 80;');
L.push('  --vc-mark-del-rgb: 248, 81, 73;');
L.push('  --vc-mark-dup-rgb: 210, 153, 34;');
L.push('}');
L.push('');

/* 01 语义色（M3-86 块操作批）：legacy `styles.css` L1086-1106 的原文。
 * 这四条在旧件里是**全站语义色**（琥珀=当前块/强调、苔绿=选中、红土=删除、clay-text=文字版），
 * 新仓主令牌没有刻度等价物（--wb-c-* 里没有 moss/amber/clay），直接照抄值。
 *
 * 必须写成 `:root, body` 而不是只有 `:root`：`--vc-amber` 内部 `color-mix(… var(--interactive-accent) …)`，
 * 而 Obsidian 把 --interactive-accent 定义在 body 上（legacy L1078-1085 那条血案注记就是为这个写的）——
 * 只放 :root 会让这条声明 invalid at computed-value time，引用它的 166 处全站静默失效。
 *
 * `--vc-shadow-3` 同理照抄：块动作条 / 移动本节弹窗都按它做浮层投影，缺了就是"菜单贴在地上"。 */
L.push('/* 01 语义色与浮层投影（legacy 01 styles.css L1086-1230 原文；无 --wb-* 刻度等价物）*/');
L.push(':root,');
L.push('body {');
L.push('  --vc-amber: color-mix(in srgb, var(--interactive-accent) 78%, #d4a05a);');
L.push('  --vc-moss: #587a5f;');
L.push('  --vc-clay: #a26653;');
L.push('  --vc-clay-text: color-mix(in srgb, var(--vc-clay) 62%, var(--text-normal));');
L.push('  --vc-shadow-3: 0 10px 28px rgba(0, 0, 0, 0.18), 0 2px 8px rgba(0, 0, 0, 0.08);');
L.push('}');
L.push('');

/* P0（2026-12-22）：合一后消费方仍在引、但 tokens.css 从未定义的一批旧变量 —— 缺了就是
 * invalid at computed-value time：统计饼图/曲线/树图的 fill/stroke 直接变黑或不渲染
 * （261222 人工报告问题十四），01 中文档条/字数分布色与 03 树形层级线整块失效。
 *   · 02：--hb-chart-*（16 个图表色）、--hb-tag-0..9（标签占比内/外环 10 色）。
 *        旧 02 只定义了 --hb-chart-green / --hb-tag-2，其余取 02 预设低饱和色板同色系补全。
 *   · 01：--vc-xdup / --vc-sediment / --vc-green / --vc-red / --vc-pos / --vc-neg /
 *         --vc-wr-1..6 / --vc-tt-green（legacy 01 styles.css 原文）。
 *   · 03：--hdd-gutter-similar / --hdd-warn-border / --hd-bottom-safe / --ds-hair-14（legacy 03 原文）。
 *   · 共用：--wb-c-white（纸白常量）、--hb-bottom-safe、--p01-vc-radius-s、--p03-ds-hair-8、
 *         --hb-color-border、--ds-head-bg / --ds-hair-strong（legacy 00-ds.css）。
 * 全部写进生成器：直接手改 tokens.css 会被下一次 npm run tokens 抹掉。 */
L.push('/* P0（2026-12-22）：合并后补回的旧三插件变量（图表/标签色板 + 01/03 语义色与几何）*/');
L.push('body {');
const legacyColorVars = [
  ['--wb-c-white', '#ffffff'],
  ['--hb-color-border', 'var(--wb-c-line)'],
  // 02 统计图表调色板（--hb-chart-*）
  ['--hb-chart-green', '#5aa88c'],
  ['--hb-chart-red', '#c26a6a'],
  ['--hb-chart-blue', '#6f93a6'],
  ['--hb-chart-amber', '#b8a06a'],
  ['--hb-chart-violet', '#9a86a8'],
  ['--hb-chart-indigo', '#8094b0'],
  ['--hb-chart-cyan', '#6f9ba0'],
  ['--hb-chart-pink', '#c29282'],
  ['--hb-chart-lime', '#9fa86c'],
  ['--hb-chart-orange', '#c08a76'],
  ['--hb-chart-gray', '#909aa3'],
  ['--hb-chart-gray-light', '#c2c9cd'],
  ['--hb-chart-purple', '#a889a0'],
  ['--hb-chart-fuchsia', '#b48aa8'],
  ['--hb-chart-slate-teal', '#6f8f96'],
  ['--hb-chart-warm-ochre', '#bf9a62'],
  // 02 标签占比饼图 10 色（与 memoriaStatsService innerRingColor 的 i%10 一一对应）
  ['--hb-tag-0', '#8d86b8'],
  ['--hb-tag-1', '#6f90b8'],
  ['--hb-tag-2', '#b8946a'],
  ['--hb-tag-3', '#a8a06a'],
  ['--hb-tag-4', '#b5716b'],
  ['--hb-tag-5', '#b07fa6'],
  ['--hb-tag-6', '#6b9ea8'],
  ['--hb-tag-7', '#7fa37a'],
  ['--hb-tag-8', '#c08a62'],
  ['--hb-tag-9', '#9b86ad'],
  // 01 地层语义色 / 字数分布 / 时间旅行色
  ['--vc-xdup', '#66808f'],
  ['--vc-sediment', '#a89063'],
  ['--vc-green', '#3f7d59'],
  ['--vc-red', '#d15656'],
  ['--vc-pos', 'var(--vc-moss)'],
  ['--vc-neg', 'var(--vc-clay)'],
  ['--vc-wr-1', '#60a5fa'],
  ['--vc-wr-2', '#7c8cf8'],
  ['--vc-wr-3', '#a78bfa'],
  ['--vc-wr-4', '#c084fc'],
  ['--vc-wr-5', '#e879a6'],
  ['--vc-wr-6', '#f0a868'],
  ['--vc-tt-green', '#2ea043'],
  // 03 看板与移动避让
  ['--hdd-gutter-similar', '#c48e5c'],
  ['--hdd-warn-border', 'rgba(255, 159, 67, 0.42)'],
  ['--hd-bottom-safe', 'calc(64px + env(safe-area-inset-bottom, 0px))'],
  ['--hb-bottom-safe', 'calc(56px + env(safe-area-inset-bottom))'],
  ['--wb-mobile-toolbar-safe', 'calc(56px + env(safe-area-inset-bottom, 0px))'],
  // 共用尺寸 / 00-ds 头卡底
  ['--ds-hair-14', '14px'],
  ['--ds-hair-strong', 'color-mix(in srgb, var(--text-normal) 18%, var(--background-primary))'],
  ['--ds-head-bg', 'color-mix(in srgb, #587a5f 15%, var(--background-primary))'],
  ['--p01-vc-radius-s', 'var(--wb-r-1)'],
  ['--p03-ds-hair-8', 'var(--wb-sp-2)'],
];
for (const [name, value] of legacyColorVars) L.push(`  ${name}: ${value};`);
L.push('}');
L.push('');
fs.mkdirSync(path.join(ROOT, 'src', 'core', 'tokens'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'src', 'core', 'tokens', 'tokens.css'), L.join('\n'), 'utf8');

const report = {
  generatedAt: new Date().toISOString(),
  canonical: Object.fromEntries(order.map((c) => [c, SCALES[c].tokens.length])),
  aliases: aliases.filter((a) => a.old !== a.target).length + colorAliases.length,
  aliasByCat: Object.fromEntries(order.map((c) => [c, (byCat.get(c) || []).length])),
  colorAliases,
  slots: { light: SLOTS_LIGHT.length, dark: SLOTS_DARK.length },
  contextual,
  unmapped: unmapped,
};
fs.writeFileSync(path.join(ROOT, 'docs', 'tokens', '04-接线.json'), JSON.stringify(report, null, 2), 'utf8');

console.log(JSON.stringify({ canonical: report.canonical, aliases: report.aliases, colorAliases: colorAliases.length, slots: report.slots, contextual: contextual.length, unmapped: unmapped.length }, null, 2));
console.log('\n上下文重定义（不接线）：');
for (const c of contextual) console.log(`  ${c.old} (${c.cat}) x${c.declCount} = ${c.values.join(' | ')}`);
console.log('\n未接线（同类但值不在刻度，保持原样）：');
for (const u of unmapped) console.log(`  ${u.old} (${u.cat}) = ${u.value}`);
