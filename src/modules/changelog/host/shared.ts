// 装配层共用的小东西：视图 id 常量 + 两个纯函数。
//
// 为什么视图 id 写字面量而不从 `ports/01/views/*.ts` 引常量：
// 那些视图动辄 100KB+，引一个常量会把整份闭包拖进 host 的依赖图，而 host 是**所有视图**的装配点 ——
// 一旦成环，"哪个视图先加载"就会影响行为（冒烟里如此，真机同理）。这里只写同值字面量。

/** 书架视图 id（与 `views/bookshelf-view.ts` 的 `BOOKSHELF_VIEW_TYPE` 同值） */
export const BOOKSHELF_VIEW_TYPE = "vault-changelog-bookshelf";

/** 高级搜索视图 id（待查片段存完要刷新它的面板） */
export const AI_SEARCH_VIEW_TYPE = "vault-changelog-ai-search";

/** 阅读画像视图 id（书架改阅读状态后联动刷新） */
export const READING_PROFILE_VIEW_TYPE = "vault-changelog-reading-profile";

/**
 * 待查片段入库前的归一 + 截断（旧 `main.ts:1391` 的 `phraseKey`）。
 * `addSavedPhrase` 与 `hasSavedPhrase` 共用 —— 旧注释原话"避免两处规则漂移"。
 * 换行 / 制表符压成空格：待查片段走 `indexOf` 精确子串检索，跨行会失配；上限 500 字（`MAX_SAVED_PHRASE`）。
 */
export const phraseKeyOf = (text: string): string => {
  const clean = (text ?? "").replace(/[\r\n\t]+/g, " ").trim();
  return clean.length > 500 ? clean.slice(0, 500) : clean;
};

/**
 * 装配层的"吞掉但留痕"：门面上没有 01 的 swallow 依赖，这里只打日志、不抛。
 * 用在"单个订阅者/单个面板出错不该连坐其它"的地方（旧代码同一个吞法）。
 */
export const swallowHostError = (where: string, e: unknown): void => {
  // eslint-disable-next-line no-console
  console.warn(`[changelog] ${where}: ${e instanceof Error ? e.message : String(e)}`);
};
