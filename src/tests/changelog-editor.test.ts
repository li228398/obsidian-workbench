// M3-54（A2-3）：03 之外最后一组"编辑器侧"能力的**装配约定**单测。
//
// 本批把「智能自动补全 + 排版整理」搬进来，五个扩展/实例都在真机上才会动。
// 冒烟能证明"实例被造了、Suggest 被注册了"，但有一类错误它抓不到：
// **旧 data.json 是半截对象**时归一化有没有兜住。
// 判别依据：`LinterManager` 读的是 `cfg.autoMode`（"save" | "exit"），
// 缺了它两种模式都不成立 → 开关开着也从不整理，且不报错。这类"静默不工作"必须有断言钉住。

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_COMPLETION,
  DEFAULT_LINT_SETTINGS,
  normalizeCompletion,
  normalizeLinterSettings,
} from "../modules/changelog/ports/01/settings.ts";

test("排版整理：旧数据只有 enabled 时，autoMode 必须落到 exit（而不是 undefined）", () => {
  const s = normalizeLinterSettings({ enabled: true });
  assert.equal(s.autoMode, DEFAULT_LINT_SETTINGS.autoMode); // "exit"
  assert.equal(s.enabled, true); // 用户显式开的保留
  assert.equal(s.propName, DEFAULT_LINT_SETTINGS.propName); // 缺的属性名补默认
  assert.deepEqual(s.extraProps, []); // 半截数组不给 undefined
  // 逐条规则都得是布尔值（`if (cfg.blankAfterHeading)` 读的是它们）
  for (const k of [
    "blankAfterFrontmatter",
    "blankBeforeHeading",
    "blankAfterHeading",
    "collapseBlankLines",
    "trailingNewline",
    "trimTrailingSpaces",
    "collapseSpaces",
  ] as const) {
    assert.equal(typeof s[k], "boolean", `${k} 必须是布尔值`);
  }
});

test("自动补全：旧数据只有 blockRefRender=false 时，其余补默认、显式关的开关不被覆盖", () => {
  const s = normalizeCompletion({ blockRefRender: false });
  assert.equal(s.blockRefRender, false); // 显式关的不能被默认值盖回来
  assert.equal(s.enabled, DEFAULT_COMPLETION.enabled);
  assert.ok(s.scopes.length > 0, "范围表不能为空（空了等于补全全灭）");
  assert.equal(typeof s.minChars, "number");
  // 范围白名单：脏数据里的未知 scope 必须被过滤，否则 provider 表按 id 取会取到 undefined
  const dirty = normalizeCompletion({ scopes: ["currentFile", "not-a-scope", "vault"] });
  assert.deepEqual(dirty.scopes, ["currentFile", "vault"]);
});
