#!/usr/bin/env node
// 诊断：在 390 宽下找出把页面撑宽的元素
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { tmpdir } from "node:os";

const EDGE = ["C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe"].find((p) => existsSync(p));
const PORT = 9444;
const profile = join(tmpdir(), "diag-" + Date.now());
const proc = spawn(EDGE, ["--headless=new", "--disable-gpu", `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let page;
for (let i = 0; i < 40; i++) {
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
    page = (await r.json()).find((t) => t.type === "page");
    if (page) break;
  } catch {}
  await sleep(250);
}
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res) => (ws.onopen = res));
let id = 0;
const pending = new Map();
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); }
};
const send = (method, params = {}) => new Promise((res) => { const mid = ++id; pending.set(mid, res); ws.send(JSON.stringify({ id: mid, method, params })); });

const file = resolve(process.argv[2]);
await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await send("Page.navigate", { url: pathToFileURL(file).href });
await sleep(900);
const r = await send("Runtime.evaluate", {
  expression: `(() => {
    const vw = document.documentElement.clientWidth;
    const bad = [];
    document.querySelectorAll('*').forEach(el => {
      const b = el.getBoundingClientRect();
      if (b.width > vw + 1 || b.right > vw + 1) bad.push({ tag: el.tagName, cls: el.className && String(el.className).slice(0,40), w: Math.round(b.width), right: Math.round(b.right) });
    });
    return JSON.stringify({ vw, scrollW: document.documentElement.scrollWidth, bad: bad.slice(0, 14) }, null, 1);
  })()`,
  returnByValue: true,
});
console.log(r.result.value);

if (process.argv[3]) {
  const { writeFileSync } = await import("node:fs");
  const { contentSize } = await send("Page.getLayoutMetrics");
  const h = Math.min(Math.ceil(contentSize.height), Number(process.argv[4] || 1500));
  const shot = await send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: true,
    clip: { x: 0, y: 0, width: 390, height: h, scale: 2 },
  });
  writeFileSync(process.argv[3], Buffer.from(shot.data, "base64"));
  console.log("shot →", process.argv[3], h);
}

ws.close(); proc.kill();