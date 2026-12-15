#!/usr/bin/env node
/**
 * render-v2 —— 图集 v2 整页截图（Node 22 内置 WebSocket 直连 CDP）
 *
 * 为什么不用 --screenshot：那条路只能截固定窗口高度，内容一长就被切掉（v1 的硬伤）。
 * 这里用 CDP 的 Page.captureScreenshot + captureBeyondViewport，按内容真实高度整页截。
 *
 *   node scripts/render-v2.mjs "设计图集/2026-12-15-图集v2"
 */
import { readdirSync, mkdirSync, existsSync, writeFileSync, rmSync } from "node:fs";
import { join, resolve, basename } from "node:path";
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import { tmpdir } from "node:os";

const dir = resolve(process.argv[2] || "设计图集/2026-12-15-图集v2");
const views = join(dir, "views");
const pngDir = join(dir, "png");
mkdirSync(pngDir, { recursive: true });

const EDGE = [
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
].find((p) => existsSync(p));
if (!EDGE) {
  console.error("没找到 Edge/Chrome");
  process.exit(1);
}

const PORT = 9333;
const profile = join(tmpdir(), "v2-shot-profile-" + Date.now());
const proc = spawn(
  EDGE,
  [
    "--headless=new",
    "--disable-gpu",
    "--hide-scrollbars",
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profile}`,
    "--window-size=1360,900",
    "about:blank",
  ],
  { stdio: "ignore" }
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function targets() {
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const list = await r.json();
      const page = list.find((t) => t.type === "page");
      if (page) return page;
    } catch {}
    await sleep(250);
  }
  throw new Error("CDP 端口没起来");
}

const page = await targets();
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => {
  ws.onopen = res;
  ws.onerror = rej;
});

let id = 0;
const pending = new Map();
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg);
    pending.delete(msg.id);
  }
};
const send = (method, params = {}) =>
  new Promise((res, rej) => {
    const mid = ++id;
    pending.set(mid, (m) => (m.error ? rej(new Error(method + ": " + m.error.message)) : res(m.result)));
    ws.send(JSON.stringify({ id: mid, method, params }));
  });

await send("Page.enable");

const files = readdirSync(views)
  .filter((f) => f.endsWith(".html"))
  .filter((f) => !process.env.ONLY || f.includes(process.env.ONLY))
  .sort();
const SCALE = 2;
const WIDTHS = [
  { w: 1360, dir: pngDir },
  { w: 390, dir: join(pngDir, "mobile") },
];
for (const { dir: d } of WIDTHS) mkdirSync(d, { recursive: true });
let ok = 0;
const failed = [];

for (const f of files) {
  for (const { w, dir: outDir } of WIDTHS) {
    const out = join(outDir, basename(f, ".html") + ".png");
    try {
      await send("Emulation.setDeviceMetricsOverride", {
        width: w,
        height: 900,
        deviceScaleFactor: 1,
        mobile: w < 500,
      });
      await send("Page.navigate", { url: pathToFileURL(join(views, f)).href });
      await sleep(w < 500 ? 700 : 900);
      const { contentSize } = await send("Page.getLayoutMetrics");
      const h = Math.ceil(contentSize.height);
      const shot = await send("Page.captureScreenshot", {
        format: "png",
        captureBeyondViewport: true,
        clip: { x: 0, y: 0, width: w, height: h, scale: SCALE },
      });
      writeFileSync(out, Buffer.from(shot.data, "base64"));
      if (w === 1360) console.log(`${f} → ${w * SCALE}×${h * SCALE}`);
      ok++;
    } catch (e) {
      console.log(`${f} @${w} 失败: ${e.message}`);
      failed.push(`${f}@${w}`);
    }
  }
}

console.log(`rendered ${ok} / ${files.length * WIDTHS.length}（桌面 + 移动各一轮）`);
if (failed.length) console.log("failed: " + failed.join(", "));

ws.close();
proc.kill();
await sleep(400);
try {
  rmSync(profile, { recursive: true, force: true });
} catch {}