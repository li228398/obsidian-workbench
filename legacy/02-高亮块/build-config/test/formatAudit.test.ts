import { inspectFormatIssues, summarizeFormatAudit } from '../../src/services/formatAudit';

describe('formatAudit · 只读格式体检', () => {
  it('标准格式不报任何问题', () => {
    const md = [
      '# 笔记',
      '',
      '> [!highlight-主题] 标题',
      '> 正文内容在这里',
      '> ^hl-abc123',
      '',
      '下一段正文',
    ].join('\n');
    expect(inspectFormatIssues(md)).toEqual([]);
  });

  it('正文缺 > 前缀 → content-missing-quote', () => {
    const md = ['> [!highlight]', '正文没有引用前缀', '> ^hl-abc123'].join('\n');
    const issues = inspectFormatIssues(md);
    expect(issues.some((i) => i.kind === 'content-missing-quote')).toBe(true);
  });

  it('锚点在正文之前 → anchor-before-content', () => {
    const md = ['> [!highlight]', '> ^hl-abc123', '> 正文在锚点后面'].join('\n');
    const issues = inspectFormatIssues(md);
    expect(issues.some((i) => i.kind === 'anchor-before-content')).toBe(true);
  });

  it('callout 头缺闭合 ] → header-missing-bracket', () => {
    const md = ['> [!highlight-主题', '> 正文', '> ^hl-abc123'].join('\n');
    const issues = inspectFormatIssues(md);
    expect(issues.some((i) => i.kind === 'header-missing-bracket')).toBe(true);
  });

  it('callout 头缺行首 > → header-missing-quote', () => {
    const md = ['[!highlight]', '正文', '^hl-abc123'].join('\n');
    const issues = inspectFormatIssues(md);
    expect(issues.some((i) => i.kind === 'header-missing-quote')).toBe(true);
  });

  it('锚点后紧跟非空行 → anchor-no-blank-after', () => {
    const md = ['> [!highlight]', '> 正文', '> ^hl-abc123', '紧跟着的另一行'].join('\n');
    const issues = inspectFormatIssues(md);
    expect(issues.some((i) => i.kind === 'anchor-no-blank-after')).toBe(true);
  });

  it('代码围栏里的示例不报（跳过非内容区）', () => {
    const md = ['```md', '> [!highlight', '> 示例正文', '> ^hl-demo', '```'].join('\n');
    expect(inspectFormatIssues(md)).toEqual([]);
  });

  it('HTML 注释里的示例不报', () => {
    const md = ['<!--', '> [!highlight', '> 注释示例', '> ^hl-demo', '-->'].join('\n');
    expect(inspectFormatIssues(md)).toEqual([]);
  });

  it('汇总文案含只读声明，未发现时给绿色提示', () => {
    expect(summarizeFormatAudit([])).toContain('未发现');
    const r = [{ file: 'a.md', issues: [{ kind: 'header-missing-bracket' as const, line: 3, detail: 'x' }] }];
    expect(summarizeFormatAudit(r)).toContain('只读检查，未修改任何文件');
    expect(summarizeFormatAudit(r)).toContain('a.md');
  });
});
