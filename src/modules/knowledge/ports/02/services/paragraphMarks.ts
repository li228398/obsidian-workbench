// 豆包工作（插件源码不加标记）：普通段落的计划引用标记扫描（纯函数，零 Obsidian 依赖）。
// 与高亮块（callout）区分：只认不在 callout / 代码块 / frontmatter / 标题 / 表格里的普通段落，
// 段落内出现独立 `#计划引用` 即视为素材，读取同一套 `标记日期` / `标记备注` / `引用目标` 字段。
import type { HighlightBlock } from '../types.ts';
import {
  extractCitationTargets,
  extractMarkDate,
  extractMarkNote,
  hasPlanTagInContent,
  normalizeTagName,
  splitTrailingBlockId,
  stripCitationMarkup,
} from './citationService.ts';

export const PARAGRAPH_MARK_FLAG = 'paragraph';

function isSkippableLine(line: string): boolean {
  const t = line.trim();
  if (!t) return true;
  if (t.startsWith('>')) return true; // callout / 引用块由高亮块扫描负责
  if (/^#{1,6}\s/.test(t)) return true;
  if (/^\|/.test(t)) return true;
  if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(t)) return true;
  if (/^```|^~~~/.test(t)) return true;
  return false;
}

function collectTags(text: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const m of String(text || '').matchAll(/#([^\s#\[\]()（）{}"',.;:，。；：、]+)/g)) {
    const tag = normalizeTagName(m[1] || '');
    if (!tag || tag === '计划引用' || seen.has(tag)) continue;
    seen.add(tag);
    out.push(tag);
  }
  return out;
}

function hashText(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i += 1) h = ((h << 5) + h + text.charCodeAt(i)) >>> 0;
  return h.toString(36).slice(0, 6);
}

/**
 * 从一篇 Markdown 正文扫描所有带 `#计划引用` 的普通段落。
 * - 已带段尾块锚点（`^hl-…` 或任意 `^id`）的直接复用；
 * - 没锚点的手写段落给一个只读合成 id `p-<line>-<hash>`，等管理弹窗保存时再补真锚点；
 * - 返回的 `content` 已剥离 `#计划引用`/引用内联属性/锚点，可直接进卡片与大河田野。
 */
export function scanParagraphMarksInContent(content: string, filePath: string, fileName?: string): HighlightBlock[] {
  if (!content) return [];
  const lines = String(content).replace(/\r\n?/g, '\n').split('\n');
  const total = lines.length;
  const out: HighlightBlock[] = [];
  const baseName = fileName || String(filePath || '').split('/').pop() || '';
  const now = Date.now();
  let i = 0;

  // 跳过 frontmatter
  if (lines[0]?.trim() === '---') {
    let j = 1;
    while (j < total && lines[j].trim() !== '---') j += 1;
    if (j < total) i = j + 1;
  }

  let inFence = false;
  while (i < total) {
    const line = lines[i];
    const t = line.trim();
    if (/^(```|~~~)/.test(t)) {
      inFence = !inFence;
      i += 1;
      continue;
    }
    if (inFence || isSkippableLine(line)) {
      i += 1;
      continue;
    }
    // 收集一个普通段落（连续非空、且不是 callout/标题/表格/列表边界行）
    const start = i;
    const paraLines: string[] = [line];
    i += 1;
    while (i < total) {
      const next = lines[i];
      const nt = next.trim();
      if (!nt) break;
      if (/^(```|~~~)/.test(nt)) break;
      if (isSkippableLine(next)) break;
      // 列表项通常自成一段，不把两条列表项粘一起
      if (/^\s*(?:[-*+]|\d+\.)\s+/.test(next) && /^\s*(?:[-*+]|\d+\.)\s+/.test(paraLines[paraLines.length - 1])) break;
      paraLines.push(next);
      i += 1;
    }
    const raw = paraLines.join('\n');
    if (!hasPlanTagInContent(raw)) continue;
    const split = splitTrailingBlockId(raw);
    const bodyNoAnchor = split.body;
    const cleanContent = stripCitationMarkup(bodyNoAnchor);
    if (!cleanContent) continue;
    const firstLine = cleanContent.split('\n').map((s) => s.replace(/^[\s>*+\-\d.]+/, '').trim()).find(Boolean) || '段落素材';
    const title = firstLine.length > 28 ? firstLine.slice(0, 28) + '…' : firstLine;
    const target = extractCitationTargets(bodyNoAnchor)[0] || '';
    const id = split.token || `p-${start}-${hashText(raw)}`;
    const markDate = extractMarkDate(bodyNoAnchor);
    const markNote = extractMarkNote(bodyNoAnchor);
    const tags = collectTags(stripCitationMarkup(bodyNoAnchor));
    const pseudo = {
      id,
      title,
      titleAuto: true,
      theme: '',
      content: cleanContent,
      tags,
      note: markNote,
      filePath,
      fileName: baseName,
      lineNumber: start,
      createdAt: now,
      updatedAt: now,
      lastAccessedAt: null,
      fileModifiedAt: now,
      lastModifiedAt: now,
      copiedCount: 0,
      lastCopiedAt: null,
      referenceCount: 0,
      isFavorite: false,
      planToCite: true,
      sourceKind: PARAGRAPH_MARK_FLAG,
      anchored: !!split.token,
      markDate,
      markNote,
      targetDoc: target,
      paragraphText: bodyNoAnchor.trim(),
    } as unknown as HighlightBlock;
    out.push(pseudo);
  }
  return out;
}

/** 在一篇正文里定位当前段落（用于编辑器右键标记）：返回 0-based 起止行与原始文本。 */
export function findParagraphAtLine(content: string, lineNumber: number): { start: number; end: number; raw: string } | null {
  if (!content) return null;
  const lines = String(content).replace(/\r\n?/g, '\n').split('\n');
  const idx = Math.max(0, Math.min(lines.length - 1, Math.floor(Number(lineNumber) || 0)));
  if (isSkippableLine(lines[idx])) return null;
  let start = idx;
  while (start > 0 && !isSkippableLine(lines[start - 1])) start -= 1;
  let end = idx;
  while (end + 1 < lines.length && !isSkippableLine(lines[end + 1])) end += 1;
  return { start, end, raw: lines.slice(start, end + 1).join('\n') };
}

/** 给段落分配稳定锚点 id（与高亮块同一 `hl-` 命名空间，Obsidian 块链接可直接引用）。 */
export function newParagraphAnchorId(now = Date.now()): string {
  return `hl-p-${Math.floor(now / 1000)}-${Math.random().toString(36).slice(2, 7)}`;
}
