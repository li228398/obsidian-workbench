// P6-5 / P6-6：runtime-log 字节/条目上限压测。
// 模拟"异常刷屏"（海量条目 + 超大 message/detail）后，断言日志不被撑爆：
//   · 条目数 ≤ 300、单条 message ≤ 2000、detail ≤ 4000（add 内 clamp）；
//   · 落盘时 info ≤ 80 且不挤占 error/warn、截图不写盘；
//   · 无论灌多少，内存与磁盘体积有界。运行：npm test

import { test } from "node:test";
import assert from "node:assert/strict";

import { RuntimeLogStore, type LogAdapter, type LogEnv } from "../core/log/runtime-log.ts";

/** 内存 adapter：记录每次写盘内容，支持原子写的 rename/remove/exists/read */
function fakeAdapter(): LogAdapter & { files: Map<string, string> } {
  const files = new Map<string, string>();
  return {
    files,
    async exists(p) {
      return files.has(p);
    },
    async read(p) {
      const v = files.get(p);
      if (v === undefined) throw new Error("ENOENT " + p);
      return v;
    },
    async write(p, d) {
      files.set(p, d);
    },
    async remove(p) {
      files.delete(p);
    },
    async rename(from, to) {
      const v = files.get(from);
      if (v === undefined) throw new Error("ENOENT " + from);
      files.set(to, v);
      files.delete(from);
    },
    async mkdir() {},
    async list() {
      return { files: [...files.keys()], folders: [] };
    },
  };
}

test("压测：海量超大条目后内存条目/单条长度有界", async () => {
  const adapter = fakeAdapter();
  const env: LogEnv = { dir: "logs", adapter };
  const store = new RuntimeLogStore();
  await store.load(env);

  // 灌 1000 条，每条 message 1 万字、detail 2 万字（都远超上限）
  for (let i = 0; i < 1000; i++) {
    store.add("warn", "m".repeat(10000), "d".repeat(20000), `ctx-${i}`);
  }
  const all = store.getAll();
  assert.ok(all.length <= 300, `条目应 ≤300，实际 ${all.length}`);
  for (const e of all) {
    // clamp 截到 MESSAGE_MAX/DETAIL_MAX 后再补一个 6 字截断标记（…（已截断）），所以长度上限是 上限+标记
    assert.ok(e.message.length <= 2010, `message 超上限 ${e.message.length}`);
    if (e.detail) assert.ok(e.detail.length <= 4010, `detail 超上限 ${e.detail.length}`);
    if (e.message.length > 2000) assert.match(e.message, /…（已截断）$/); // 超长的确实被截断了
  }
});

test("压测：落盘体积有界，info ≤ 80 且不挤占 error/warn、截图不落盘", async () => {
  const adapter = fakeAdapter();
  const env: LogEnv = { dir: "logs", adapter };
  const store = new RuntimeLogStore();
  await store.load(env);

  // 500 条 info + 20 条 error（后加，理应都在"最近"里）
  for (let i = 0; i < 500; i++) store.add("info", `info-${i}`);
  const errIds: string[] = [];
  for (let i = 0; i < 20; i++) errIds.push(store.add("error", `err-${i}`).id);
  // 再给一条挂个截图（base64 一大串），验证不写盘
  const withShot = store.add("warn", "has-shot");
  store.attachScreenshot(withShot.id, "data:image/png;base64," + "A".repeat(50000));

  await store.saveNow();

  const raw = adapter.files.get("logs/runtime.json");
  assert.ok(raw, "应已写盘");
  const parsed = JSON.parse(raw!) as { entries: Array<{ id: string; level: string; screenshot?: string }> };
  const infos = parsed.entries.filter((e) => e.level === "info");
  assert.ok(infos.length <= 80, `落盘 info 应 ≤80，实际 ${infos.length}`);
  // 20 条 error 全部保住，不被 info 挤掉
  const errs = parsed.entries.filter((e) => e.level === "error");
  assert.equal(errs.length, 20);
  // 截图不落盘
  assert.ok(parsed.entries.every((e) => e.screenshot === undefined), "截图不应写盘");
  // 单条长度仍有界（磁盘体积有界）
  assert.ok((raw!.length as number) < 3_000_000, `落盘体积应有界，实际 ${raw!.length}`);
});

test("压测：反复 saveNow 并发也不撑爆、可重入", async () => {
  const adapter = fakeAdapter();
  const env: LogEnv = { dir: "logs", adapter };
  const store = new RuntimeLogStore();
  await store.load(env);
  for (let i = 0; i < 400; i++) store.add("warn", "x".repeat(5000));
  // 并发触发多次保存，靠写盘串行链兜住
  await Promise.all([store.saveNow(), store.saveNow(), store.saveNow()]);
  const raw = adapter.files.get("logs/runtime.json");
  assert.ok(raw);
  const parsed = JSON.parse(raw!) as { entries: unknown[] };
  assert.ok(parsed.entries.length <= 300);
});
