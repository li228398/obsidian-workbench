// M3-55：正文划线样式三档的**装配约定**单测。
//
// 这条能力的失败方式都很安静：
//   · 三键不进表 → 旧 data.json 的值读不到，档位永远默认，不报错；
//   · `normalize` 不兜 → 脏值（"dotted"/"huge"/7）被原样写到 `vc-ul-style-dotted` 这类不存在的类上，
//     body 一个有效档位都没有 → 看起来像"设置没生效"；
//   · `applyUnderlineStyle()` 在无 DOM 环境不判空 → smoke 的前半段（node）直接 TypeError。
// 三个都钉在这里。

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_UNDERLINE,
  normalizeUnderlineSettings,
} from "../modules/changelog/ports/01/settings.ts";
import { applyUnderlineStyle } from "../modules/changelog/host/underline.ts";

test("划线样式：缺项时三键都落旧默认（line / normal / 2）", () => {
  const s = normalizeUnderlineSettings(undefined);
  assert.deepEqual(s, DEFAULT_UNDERLINE);
  assert.equal(s.underlineStyle, "line");
  assert.equal(s.underlineFontSize, "normal");
  assert.equal(s.underlineClampRows, 2);
});

test("划线样式：脏值必须被挡回默认，不能透传到 body 类名上", () => {
  const s = normalizeUnderlineSettings({
    underlineStyle: "dotted",
    underlineFontSize: "huge",
    underlineClampRows: 7,
  });
  assert.equal(s.underlineStyle, "line");
  assert.equal(s.underlineFontSize, "normal");
  // 旧设置页只有 2/3/5 三档，7 落到 2（`settings.ts:4240` 同款兜底）
  assert.equal(s.underlineClampRows, 2);
});

test("划线样式：合法档位原样保留（含字符串数字的 3/5）", () => {
  const s = normalizeUnderlineSettings({
    underlineStyle: "marker",
    underlineFontSize: "large",
    underlineClampRows: "5",
  });
  assert.equal(s.underlineStyle, "marker");
  assert.equal(s.underlineFontSize, "large");
  assert.equal(s.underlineClampRows, 5);
});

test("划线样式：无 DOM 环境（node）调用 apply 不抛错", () => {
  // 单测不在浏览器里跑，`document` 未定义 —— 这里必须静默返回，而不是 TypeError
  assert.doesNotThrow(() => applyUnderlineStyle({ underlineStyle: "dashed" }));
});
