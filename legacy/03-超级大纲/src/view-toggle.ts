/**
 * 视图开关（修「点两次才生效」，2026-10-10 用户反馈）。
 *
 * 插件里到处是「点菜单项开 / 关侧边栏视图」；旧写法
 *   `const open = ws.getLeavesOfType(t).length > 0; open ? ws.detachLeavesOfType(t) : openView()`
 * 在「leaf 存在但看不见」（折叠的侧栏 / 别的标签页里）时，第一次点击只是把它 detach ——
 * 屏幕上什么都没变，用户以为没反应，必须再点一次。
 *
 * 新语义：
 *   · 已是**当前活动视图** → 关闭；
 *   · 存在但不可见 → 聚焦展开（revealLeaf，含展开折叠的侧栏）；
 *   · 不存在 → 打开。
 *
 * 独立成文件是为了让 launcher-menu 与 guide-modal 共用，且避免二者互相 import 形成环。
 */
import type { Workspace } from "obsidian";

export function toggleViewWith(
    ws: Workspace,
    viewType: string,
    openFn: () => void | Promise<void>
): void {
    const leaves = ws.getLeavesOfType(viewType);
    if (leaves.length === 0) {
        void openFn();
        return;
    }
    if (leaves.some((l) => l === ws.activeLeaf)) {
        ws.detachLeavesOfType(viewType);
        return;
    }
    // 存在但不可见：把它显示 / 聚焦出来（含展开折叠的侧栏）
    void ws.revealLeaf(leaves[0]);
}
