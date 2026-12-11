import { Plugin } from "obsidian";

/**
 * 批次 01（2026-12-07）：底部安全区变量 `--hd-safe-bottom` 的运行时注入。
 *
 * 为什么不能只写 `env(safe-area-inset-bottom)`：
 * Obsidian 移动端在内容区上面还叠了一条原生底栏（标签页切换 / 导航），
 * 它不参与 CSS 安全区，滚动容器算出来的底距永远是 0 —— 最后一条卡就被压在栏下。
 * 过去本插件在 CSS 里写死 64px，机型一换就错位。
 *
 * 口径：量「贴在窗口底部」的那条原生栏的实际高度，四舍五入写入 body 变量；
 * 桌面 / 量不到时回落 0；移动端完全找不到栏时按 48 兜底（仍叠加 CSS 里的 env()）。
 * 只写变量，不碰任何其它样式。
 */
const MOBILE_BAR_SELECTORS = [
    ".mobile-nav-bar",
    ".mobile-toolbar",
    ".mobile-tab-bar",
    ".workspace-mobile-nav",
];

function isMobileBody(body: HTMLElement): boolean {
    return (
        body.classList.contains("is-mobile") ||
        body.classList.contains("is-phone") ||
        body.classList.contains("is-tablet")
    );
}

export function installHdSafeArea(plugin: Plugin): void {
    const body = document.body;
    if (!body) return;

    let raf = 0;

    const measure = (): void => {
        raf = 0;
        if (!isMobileBody(body)) {
            body.style.setProperty("--hd-safe-bottom", "0px");
            return;
        }
        let height = 0;
        let found = false;
        for (const sel of MOBILE_BAR_SELECTORS) {
            const el = body.querySelector<HTMLElement>(sel);
            if (!el) continue;
            found = true;
            const r = el.getBoundingClientRect();
            // 只认「贴着窗口底」的那条：键盘上方的格式栏不算底栏
            if (r.height > 0 && r.bottom >= window.innerHeight - 4) {
                height = Math.max(height, r.height);
            }
        }
        if (!found) height = 48;
        body.style.setProperty("--hd-safe-bottom", `${Math.round(height)}px`);
    };

    const schedule = (): void => {
        if (raf) return;
        raf = window.requestAnimationFrame(measure);
    };

    plugin.registerDomEvent(window, "resize", schedule);
    plugin.registerDomEvent(window, "orientationchange", schedule);
    plugin.registerEvent(plugin.app.workspace.on("layout-change", schedule));
    plugin.register(() => {
        if (raf) window.cancelAnimationFrame(raf);
    });

    // 先量一次；布局就绪后再量（启动早期底栏还没建出来）
    measure();
    plugin.app.workspace.onLayoutReady(schedule);
}
