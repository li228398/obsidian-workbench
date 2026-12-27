// 大纲收藏 JSON 备份：解析 + 标题匹配（纯函数，零 Obsidian 依赖，可单测）
//
// 备份来源两种都吃：
//   1. 高亮块 App「喜欢与大纲」导出的 hlb-prefs-backup JSON（含 favoriteDocs / outlineBookmarks）
//   2. 高亮块镜像目录里的 snapshot.json（outlineBookmarks 在 library 下）
//   以及直接只有 { outlineBookmarks: [...] } 或顶层数组的简化 JSON。
//
// 注意：App 的 outlineBookmarks 是只读投影（不含正文），回导时不能盲信旧行号，
// 必须按「文件 + 标题（coreTitle）+ 层级 + 祖先链 + 同名出现序号」在当前库里重新定位标题。

export type ImportedReadState = "unread" | "reading" | "done";

export interface ImportedOutlineBookmark {
  /** 备份原 id；可能为空，由收藏库生成新 id */
  id: string;
  filePath: string;
  fileName: string;
  title: string;
  displayName?: string;
  groupPath: string[];
  level: number;
  /** 同文件同 coreTitle 的第几次出现（0 起）；旧备份可能没有 */
  occurrence?: number;
  /** 收藏时的祖先标题链（自外向内）；旧备份可能没有 */
  ancestorTitles?: string[];
  readState: ImportedReadState;
  progress?: number;
  note?: string;
  status: string;
  wordCount?: number;
  createdAt?: number;
  updatedAt: number;
}

export interface ParsedOutlineBackup {
  format: "prefs" | "snapshot" | "bookmarks" | "array";
  exportedAt?: string;
  vaultName?: string;
  favoriteDocsCount: number;
  bookmarks: ImportedOutlineBookmark[];
  /** 数组里字段残缺、被跳过的条目数 */
  skippedInvalid: number;
}

export type ParseOutlineBackupResult =
  | { ok: true; value: ParsedOutlineBackup }
  | { ok: false; error: string };

export interface BackupHeadingCandidate {
  original: string;
  coreTitle: string;
  level: number;
  line: number;
  /** 祖先标题链（自外向内，不含自身） */
  ancestors: string[];
  /** 同文件同 coreTitle 的出现序号（0 起） */
  occurrence: number;
}

export interface BackupHeadingMatch {
  heading: BackupHeadingCandidate;
  /** 多个同分候选（缺少祖先/序号线索时可能发生，取文件里第一个） */
  ambiguous: boolean;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function toNum(value: unknown): number | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

function toText(value: unknown, max = 500): string {
  return String(value ?? "").trim().slice(0, max);
}

function normalizeReadState(value: unknown): ImportedReadState {
  const s = String(value ?? "").trim().toLowerCase();
  if (s === "reading") return "reading";
  if (s === "done" || s === "read") return "done";
  return "unread";
}

function normalizeGroupPath(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const raw of value) {
    const part = toText(raw, 60);
    if (part) out.push(part);
    if (out.length >= 12) break;
  }
  return out;
}

function normalizeAncestors(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out = value.map((v) => String(v ?? "").trim()).filter(Boolean).slice(0, 12);
  return out.length ? out : undefined;
}

function normalizeImported(raw: unknown): ImportedOutlineBookmark | null {
  const r = asRecord(raw);
  if (!r) return null;
  const filePath = toText(r.filePath, 1000).replace(/\\/g, "/");
  const title = toText(r.title, 300) || toText(r.displayName, 300);
  if (!filePath || !title) return null;
  const fileName = toText(r.fileName, 200) || (filePath.split("/").pop() || filePath).replace(/\.md$/i, "");
  const displayName = toText(r.displayName, 120);
  const noteRaw = r.note;
  const note = noteRaw === undefined || noteRaw === null ? undefined : String(noteRaw).slice(0, 4000);
  const progressRaw = toNum(r.progress);
  const wordCountRaw = toNum(r.wordCount);
  const createdAtRaw = toNum(r.createdAt);
  const updatedAtRaw = toNum(r.updatedAt) ?? 0;
  const levelRaw = toNum(r.level) ?? 0;
  const occurrenceRaw = toNum(r.occurrence);
  return {
    id: toText(r.id, 160),
    filePath,
    fileName,
    title,
    ...(displayName ? { displayName } : {}),
    groupPath: normalizeGroupPath(r.groupPath),
    level: Math.max(0, Math.min(6, Math.round(levelRaw))),
    ...(occurrenceRaw !== undefined ? { occurrence: Math.max(0, Math.round(occurrenceRaw)) } : {}),
    ...(normalizeAncestors(r.ancestorTitles) ? { ancestorTitles: normalizeAncestors(r.ancestorTitles) } : {}),
    readState: normalizeReadState(r.readState),
    ...(progressRaw !== undefined ? { progress: Math.max(0, Math.min(100, Math.round(progressRaw))) } : {}),
    ...(note !== undefined ? { note } : {}),
    status: toText(r.status, 40) || "ok",
    ...(wordCountRaw !== undefined ? { wordCount: Math.max(0, Math.round(wordCountRaw)) } : {}),
    ...(createdAtRaw !== undefined && createdAtRaw > 0 ? { createdAt: Math.round(createdAtRaw) } : {}),
    updatedAt: Math.max(0, Math.round(updatedAtRaw)),
  };
}

/** 解析备份 JSON；所有失败都返回可读中文原因，不抛异常。 */
export function parseOutlineBackupJson(raw: string): ParseOutlineBackupResult {
  const text = String(raw ?? "").replace(/^\uFEFF/, "").trim();
  if (!text) return { ok: false, error: "备份文件是空的，无法读取。" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    return {
      ok: false,
      error: `不是合法的 JSON 文件：${e instanceof Error ? e.message : "解析失败"}`,
    };
  }

  let format: ParsedOutlineBackup["format"] | null = null;
  let rawList: unknown[] | null = null;
  let favoriteDocsCount = 0;
  let exportedAt: string | undefined;
  let vaultName: string | undefined;

  if (Array.isArray(parsed)) {
    format = "array";
    rawList = parsed;
  } else {
    const obj = asRecord(parsed);
    if (!obj) return { ok: false, error: "备份内容不是对象或数组，无法识别。" };
    exportedAt = toText(obj.exportedAt, 80) || undefined;
    vaultName = toText(obj.vaultName, 200) || undefined;
    if (Array.isArray(obj.favoriteDocs)) favoriteDocsCount = obj.favoriteDocs.length;
    if (obj.kind === "hlb-prefs-backup" && Array.isArray(obj.outlineBookmarks)) {
      format = "prefs";
      rawList = obj.outlineBookmarks;
    } else if (Array.isArray(obj.outlineBookmarks)) {
      format = "bookmarks";
      rawList = obj.outlineBookmarks;
    } else {
      const lib = asRecord(obj.library);
      if (lib && Array.isArray(lib.outlineBookmarks)) {
        format = "snapshot";
        rawList = lib.outlineBookmarks;
        if (!vaultName) vaultName = toText(lib.vaultName, 200) || undefined;
      }
    }
  }

  if (!format || !rawList) {
    return {
      ok: false,
      error: "没有找到 outlineBookmarks 数组。请选择高亮块 App「喜欢与大纲」导出的备份 JSON，或高亮块镜像里的 snapshot.json。",
    };
  }

  const bookmarks: ImportedOutlineBookmark[] = [];
  let skippedInvalid = 0;
  for (const item of rawList) {
    const normalized = normalizeImported(item);
    if (normalized) bookmarks.push(normalized);
    else skippedInvalid++;
  }

  return {
    ok: true,
    value: {
      format,
      ...(exportedAt ? { exportedAt } : {}),
      ...(vaultName ? { vaultName } : {}),
      favoriteDocsCount,
      bookmarks,
      skippedInvalid,
    },
  };
}

/** 标题宽松归一：全角转半角 + 去标点空白 + 小写。仅作匹配兜底（正式 coreTitle 由 HeadingIndex 算）。 */
export function normalizeBackupTitle(text: string): string {
  return String(text ?? "")
    .normalize("NFKC")
    .replace(/[\p{P}\p{S}\s]+/gu, "")
    .toLowerCase();
}

function coreOfTitle(title: string, coreOf?: (text: string) => string): string {
  const raw = String(title ?? "").trim();
  if (!raw) return "";
  if (coreOf) {
    try {
      const v = String(coreOf(raw) ?? "").trim();
      if (v) return v;
    } catch {
      /* 回落到内置宽松归一 */
    }
  }
  return normalizeBackupTitle(raw);
}

function ancestorScore(imported: string[] | undefined, actual: string[], coreOf?: (text: string) => string): number {
  if (!imported || imported.length === 0) return 0;
  const a = imported.map((x) => coreOfTitle(x, coreOf));
  const b = actual.map((x) => coreOfTitle(x, coreOf));
  if (!a.length || !b.length) return -1;
  if (a.length === b.length && a.every((x, i) => x === b[i])) return 3;
  // 标题可能整体被搬进更深/更浅的上级：比较后缀，至少保留 2 项吻合才加分
  const n = Math.min(a.length, b.length);
  let same = 0;
  for (let i = 1; i <= n; i++) {
    if (a[a.length - i] === b[b.length - i]) same++;
    else break;
  }
  if (same >= 2) return 2;
  return -1;
}

/**
 * 在当前文件的标题列表里定位备份条目对应的标题。
 * 评分：coreTitle 命中为基准；同层级 +2；祖先链完全一致 +3 / 后缀吻合 ≥2 项 +2；
 * 同名出现序号一致 +2。全部同分时取文件里靠前的那个，并标记 ambiguous。
 */
export function matchBackupHeading(
  bookmark: Pick<ImportedOutlineBookmark, "title" | "level" | "occurrence" | "ancestorTitles">,
  headings: BackupHeadingCandidate[],
  coreOf?: (text: string) => string,
): BackupHeadingMatch | null {
  if (!Array.isArray(headings) || headings.length === 0) return null;
  const wantCore = coreOfTitle(bookmark.title, coreOf);
  const wantLoose = normalizeBackupTitle(bookmark.title);
  if (!wantCore && !wantLoose) return null;

  const candidates = headings.filter((h) => {
    const hCore = h.coreTitle || coreOfTitle(h.original, coreOf);
    return (wantCore && hCore === wantCore) || (wantLoose && normalizeBackupTitle(h.original) === wantLoose);
  });
  if (!candidates.length) return null;

  const scoreOf = (h: BackupHeadingCandidate): number => {
    let score = 4;
    const wantLevel = Math.round(Number(bookmark.level) || 0);
    if (wantLevel > 0) score += h.level === wantLevel ? 2 : -1;
    const av = ancestorScore(bookmark.ancestorTitles, h.ancestors, coreOf);
    if (av !== 0) score += av;
    if (typeof bookmark.occurrence === "number" && Number.isFinite(bookmark.occurrence)) {
      score += h.occurrence === Math.round(bookmark.occurrence) ? 2 : -1;
    }
    return score;
  };

  const scored = candidates
    .map((h) => ({ h, score: scoreOf(h) }))
    .sort((a, b) => b.score - a.score || a.h.line - b.h.line);
  const top = scored[0];
  const ambiguous = scored.length > 1 && scored[1].score === top.score;
  return { heading: top.h, ambiguous };
}