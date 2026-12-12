// 域：待查片段（saved phrases）。
//
// 出处：旧主类 `main.ts:1391`（phraseKey）/ `1412`（addSavedPhrase）/ `1574`（remove）/ `1581`（rename）
// / `1401`（hasSavedPhrase）。这是 01 里第一批"视图直接调 `plugin.<业务方法>`"的东西，
// 实现只在旧主类，不在设置系统、也不在任何被搬的模块里 → 只能逐句照抄。
//
// 四个方法共用同一条归一规则（`phraseKeyOf`）：**两处规则不许漂移**是旧注释的原话。
// 所以这里把它做成一个域模块，而不是散在装配函数里 —— 后面谁要加"导入/导出片段"，加在这个文件里。

import type { ChangelogAppPort } from "../public.ts";
import { AI_SEARCH_VIEW_TYPE, phraseKeyOf } from "./shared.ts";
import type { LegacyChangelogHost } from "./types.ts";

interface SavedPhrase {
  id: string;
  text: string;
  createdAt: string;
  sourcePath?: string;
  note?: string;
}

export interface PhraseDeps {
  app: ChangelogAppPort;
  settings: LegacyChangelogHost["settings"];
  /** 整表写回状态桶（与装配层同一个函数，别在这里另起一份） */
  save: () => Promise<void>;
}

export type PhraseApi = Pick<
  LegacyChangelogHost,
  "addSavedPhrase" | "removeSavedPhrase" | "renameSavedPhrase" | "hasSavedPhrase"
>;

export function createPhraseApi({ app, settings, save }: PhraseDeps): PhraseApi {
  /** 当前清单（每次现取：`saveSettings` 是整表覆盖，缓存一份就会写回旧引用） */
  const list = (): SavedPhrase[] => (settings.savedPhrases ??= []) as SavedPhrase[];

  return {
    /**
     * 逐句照抄旧 `main.ts:1412`：
     *   · 空文本 → `{ok:false, reason:"文本是空的"}`（不抛：视图直接把 reason 弹给用户）；
     *   · 判重比的是**换算后**的文本，不是原文；
     *   · 新条目 `unshift` 到头部（最近的排最前），id 是 `p<时间戳><4 位随机>`；
     *   · 存完刷新已打开的高级搜索视图的片段面板（`refreshPhrasePanel`，认方法不认 instanceof）。
     */
    addSavedPhrase: async (text, opts = {}) => {
      const clean = (text ?? "").replace(/[\r\n\t]+/g, " ").trim();
      const capped = phraseKeyOf(text);
      const truncated = clean.length > 500;
      if (!capped) return { ok: false, reason: "文本是空的" };
      const items = list();
      if (items.some((x) => x.text === capped)) return { ok: false, reason: "这个片段已经在清单里了" };
      items.unshift({
        id: `p${Date.now()}${Math.random().toString(36).slice(2, 6)}`,
        text: capped,
        createdAt: new Date().toISOString(),
        sourcePath: opts.sourcePath,
        note: opts.note,
      });
      await save();
      for (const leaf of app.workspace.getLeavesOfType(AI_SEARCH_VIEW_TYPE)) {
        const view = leaf.view as { refreshPhrasePanel?: () => void } | null;
        view?.refreshPhrasePanel?.();
      }
      return { ok: true, truncated };
    },

    removeSavedPhrase: async (id: string): Promise<void> => {
      settings.savedPhrases = list().filter((x) => x.id !== id);
      await save();
    },

    renameSavedPhrase: async (id: string, note: string): Promise<void> => {
      const hit = list().find((x) => x.id === id);
      if (!hit) return;
      hit.note = note.trim() || undefined;
      await save();
    },

    /**
     * 旧 `main.ts:1401`：比的是**换算后**的文本（归一 + 500 字截断），空文本直接 false。
     * 与 `addSavedPhrase` 的判重同一条口径。
     */
    hasSavedPhrase: (text: string): boolean => {
      const key = phraseKeyOf(text);
      if (!key) return false;
      return list().some((x) => x.text === key);
    },
  };
}
