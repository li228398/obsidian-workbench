import { findCalloutRangeInFile, findBlockFileAnywhere, buildAnchorIndex } from '../../src/services/scanService';

describe('scanService.findCalloutRangeInFile', () => {
  it('locates callout by standalone anchor line', () => {
    const lines = [
      '> [!highlight] title',
      '> content here',
      '> ^hl-abc123'
    ];
    const r = findCalloutRangeInFile(lines, 'hl-abc123');
    expect(r.calloutStart).toBe(0);
    expect(r.calloutEnd).toBe(2);
  });

  it('accepts blockId with leading ^', () => {
    const lines = ['> [!highlight]', '> body', '> ^hl-xyz'];
    const r = findCalloutRangeInFile(lines, '^hl-xyz');
    expect(r.calloutStart).toBe(0);
    expect(r.calloutEnd).toBe(2);
  });

  it('falls back to fuzzy anchor match when trimmed', () => {
    const lines = ['> [!highlight]', '> text', '   ^hl-fuzzy   '];
    const r = findCalloutRangeInFile(lines, 'hl-fuzzy');
    expect(r.calloutStart).toBe(0);
  });

  it('locates callout by legacy id:: metadata when no anchor', () => {
    const lines = [
      '> [!highlight] note',
      '> some text id:: hl-legacy',
      '> more'
    ];
    const r = findCalloutRangeInFile(lines, 'hl-legacy');
    expect(r.calloutStart).toBe(0);
  });

  it('returns -1,-1 when block not found', () => {
    const lines = ['> [!highlight]', '> no anchor here'];
    const r = findCalloutRangeInFile(lines, 'hl-missing');
    expect(r.calloutStart).toBe(-1);
    expect(r.calloutEnd).toBe(-1);
  });

  it('handles nested callouts picking the nearest highlight start', () => {
    const lines = [
      '> [!note] outer',
      '> > [!highlight] inner',
      '> > inner body',
      '> > ^hl-nested'
    ];
    const r = findCalloutRangeInFile(lines, 'hl-nested');
    expect(r.calloutStart).toBe(1);
    expect(r.calloutEnd).toBe(3);
  });

  it('is robust to empty / non-array input', () => {
    expect(findCalloutRangeInFile([], 'hl-x')).toEqual({ calloutStart: -1, calloutEnd: -1 });
  });

  // 回归防护：锚点匹配一度用 endsWith('^id')，会把「别的笔记里引用该块的正文行」
  // 也判成锚点 → findBlockFileAnywhere 定位到引用方文件 → 上层据此删/改错文件的正文。
  it('does NOT mistake reference lines in another note for the anchor', () => {
    const lines = [
      '参见 ^hl-abc123',        // 正文里的裸引用
      '![[笔记#^hl-abc123]]',   // 嵌入引用
      '[[笔记#^hl-abc123|别名]]', // 带别名的链接
      '> [!note] 无关 callout',
      '> 无关内容'
    ];
    const r = findCalloutRangeInFile(lines, 'hl-abc123');
    expect(r.calloutStart).toBe(-1);
    expect(r.calloutEnd).toBe(-1);
  });

  // 兼容历史数据：锚点写在 callout 内容行行尾（宽松兜底，要求行首为 `>`）
  it('still accepts an anchor at the end of a callout content line', () => {
    const lines = ['> [!highlight] t', '> body ^hl-tail'];
    const r = findCalloutRangeInFile(lines, 'hl-tail');
    expect(r.calloutStart).toBe(0);
    expect(r.calloutEnd).toBe(1);
  });

  // 兼容历史宽松格式：锚点顶格写在 callout 下方（无 > 前缀）→ 深度算不出来，
  // 退化为「最近的 callout」，不能直接判 NOT_FOUND（否则旧块在视图里消失）。
  it('locates the nearest callout for a legacy anchor without ">" prefix', () => {
    const lines = ['> [!highlight] old', '> body', '', '^hl-old'];
    const r = findCalloutRangeInFile(lines, 'hl-old');
    expect(r.calloutStart).toBe(0);
    expect(r.calloutEnd).toBe(3);
  });
});

describe('scanService.findBlockFileAnywhere', () => {
  // 轻量 vault mock：一个含锚点的文件 + 一个不含的
  // E-1b（2026-12-06）：实现改走 cachedRead（与 buildAnchorIndex 同口径），mock 两个都给上。
  const mkApp = (content: string) => {
    const read = async (f: any) => (f.path === 'a.md' ? content : 'no callout here')
    return { vault: { getMarkdownFiles: () => [{ path: 'a.md' }, { path: 'b.md' }], read, cachedRead: read } } as any
  };

  it('finds the file containing the anchor', async () => {
    const content = '> [!highlight]\n> body\n> ^hl-target\n';
    const res = await findBlockFileAnywhere(mkApp(content), 'hl-target');
    expect(res).not.toBeNull();
    expect(res!.file.path).toBe('a.md');
    expect(res!.range.calloutStart).toBe(0);
  });

  it('returns null when no file has the anchor', async () => {
    const content = '> [!highlight]\n> body\n> ^hl-other\n';
    const res = await findBlockFileAnywhere(mkApp(content), 'hl-notexist');
    expect(res).toBeNull();
  });

  // E-1b：substring 预筛只能加速、不能改变命中口径 —— 宽松格式与旧格式都必须照样找到。
  it('still finds loose (line-tail) anchors after the substring prefilter', async () => {
    const content = '> [!highlight]\n> body 末尾带锚点 ^hl-loose\n';
    const res = await findBlockFileAnywhere(mkApp(content), 'hl-loose');
    expect(res).not.toBeNull();
    expect(res!.range.calloutEnd).toBe(1);
  });

  it('still finds legacy "id::" metadata anchors after the substring prefilter', async () => {
    const content = '> [!highlight] old\n\nid:: hl-legacy\n';
    const res = await findBlockFileAnywhere(mkApp(content), 'hl-legacy');
    expect(res).not.toBeNull();
    expect(res!.range.calloutStart).toBe(0);
  });
});

// 2026-12-06 · 02-6：批量存活校验改用「一次建表」，这里锁住索引口径。
describe('scanService.buildAnchorIndex', () => {
  const mkApp = (files: Record<string, string>) => ({
    vault: {
      getMarkdownFiles: () => Object.keys(files).map((path) => ({ path })),
      cachedRead: async (f: any) => files[f.path] ?? ''
    }
  } as any);

  it('indexes standalone anchors across files', async () => {
    const app = mkApp({
      'a.md': '> [!highlight] t\n> body\n> ^hl-aaa\n',
      'b.md': '> [!note] x\n> > [!highlight] in\n> > body\n> > ^hl-bbb\n'
    });
    const idx = await buildAnchorIndex(app);
    expect(idx.get('hl-aaa')).toBe('a.md');
    expect(idx.get('hl-bbb')).toBe('b.md');
    expect(idx.size).toBe(2);
  });

  it('does not index reference lines from other notes', async () => {
    const app = mkApp({
      'ref.md': '参见 ^hl-abc123\n![[笔记#^hl-abc123]]\n[[笔记#^hl-abc123|别名]]\n'
    });
    const idx = await buildAnchorIndex(app);
    expect(idx.size).toBe(0);
  });

  it('keeps the first file when the same anchor appears twice', async () => {
    const app = mkApp({
      'a.md': '> ^hl-dup\n',
      'b.md': '> ^hl-dup\n'
    });
    const idx = await buildAnchorIndex(app);
    expect(idx.get('hl-dup')).toBe('a.md');
    expect(idx.size).toBe(1);
  });

  it('returns an empty map for an empty vault and survives read errors', async () => {
    expect((await buildAnchorIndex(mkApp({}))).size).toBe(0);
    const app = {
      vault: {
        getMarkdownFiles: () => [{ path: 'bad.md' }, { path: 'ok.md' }],
        cachedRead: async (f: any) => {
          if (f.path === 'bad.md') throw new Error('locked');
          return '> ^hl-ok\n';
        }
      }
    } as any;
    const idx = await buildAnchorIndex(app);
    expect(idx.get('hl-ok')).toBe('ok.md');
  });
});
