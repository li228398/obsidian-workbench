// 批一反馈单测：切换条体检报告的纯函数拼装（switcher-audit.ts）。
//
// 守三件事：
//   ① 挂条三数（总数/已开/挂条）与缺条清单按事实原样落文本，不美化；
//   ② 缺条逐叶明细带「疑似延迟视图」判词（contentEl 不在文档 = 未真正渲染），
//      把「挂条失败」和「视图根本没渲染」分开——上一轮就是这两个混在一起；
//   ③ 样式体检缺失时降级占位，不抛异常。

import { test } from "node:test";
import assert from "node:assert/strict";

import { installTestHooks } from "./helpers/test-hooks.mjs";

installTestHooks();

const { buildAuditText } = await import("../core/diagnostics/switcher-audit.ts");

const baseSw = {
  pluginId: "obsidian-workbench",
  version: "0.1.0",
  totalViews: 52,
  openViews: 11,
  withBar: 3,
  moduleOff: [],
  missing: [
    {
      id: "vault-changelog-sync-refs",
      leaves: [
        {
          ctor: "SyncRefsView",
          type: "vault-changelog-sync-refs",
          connected: false,
          childCount: 0,
          barInContent: false,
          barInContainer: false,
        },
      ],
    },
  ],
};

const baseSt = {
  vars: [["--wb-c-paper-warm", "#FDFCF7"] as const],
  modalCanary: { backgroundColor: "rgba(0, 0, 0, 0)" },
  barCanary: { backgroundColor: "rgb(245, 246, 248)" },
  btnCanary: { borderTopWidth: "0px" },
  sheetTotal: 4,
  sheetHitToken: 1,
  sheetHitNav: 1,
  sheetHitBar: 1,
  grainProbe: { beforeBackgroundImage: "feTurbulence 已叠印", beforeOpacity: "0.06" },
  modalShell: { "modalEl.className": "modal" },
};

test("体检文本：三数、缺条清单、逐叶明细与延迟视图判词都在", () => {
  const text = buildAuditText(baseSw as never, baseSt as never, "2026-12-14T12:00:00.000Z");
  assert.match(text, /全部视图 52 个 · 已开 11 个 · 挂条 3\/11/);
  assert.match(text, /缺条：vault-changelog-sync-refs/);
  assert.match(text, /类 SyncRefsView \| 子元素 0 \| 在文档 否/);
  assert.match(text, /疑似延迟视图/);
  assert.match(text, /含 --wb-c-paper-warm 定义 1 张/);
  assert.match(text, /时间：2026-12-14T12:00:00.000Z/);
});

test("无缺条时输出「缺条：无」，且不带逐叶明细", () => {
  const text = buildAuditText(
    { ...baseSw, missing: [] } as never,
    baseSt as never,
    "2026-12-14T12:00:00.000Z",
  );
  assert.match(text, /缺条：无/);
  assert.doesNotMatch(text, /疑似延迟视图/);
});

test("样式体检缺失时降级为占位文本，不抛异常", () => {
  const text = buildAuditText(baseSw as never, null, "2026-12-14T12:00:00.000Z");
  assert.match(text, /不支持 DOM 实测/);
});
