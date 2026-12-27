// P8-1 新手引导（2026-12-17）
// 轻量欢迎/快速上手面板：只讲「在哪找入口」三件事，不堆功能清单。
// 首次安装（真实 Obsidian 环境）自动弹一次；之后可用命令「工作台：新手引导」随时重看。
import { Modal, setIcon, type App } from "obsidian";
import { applyModalLanguage } from "./modal-language.ts";

export const WELCOME_SEEN_KEY = "workbench-welcome-guide-v1";

interface Step {
	readonly icon: string;
	readonly title: string;
	readonly desc: string;
}

// 2026-12-27（R-7-B · Daily Workbench 借鉴）：三步收口、一屏一个主动作。
const STEPS: readonly Step[] = [
	{ icon: "layout-grid", title: "侧栏网格图标 = 功能菜单", desc: "点击左侧边栏的网格图标，一次看到全部视图与功能入口。" },
	{ icon: "panels-top-left", title: "视图切换条随手切", desc: "视图顶部按「模块 / 分组」排列切换条；向下滚动自动收起，向上滚动或回顶出现。" },
	{ icon: "command", title: "命令与设置都带「工作台」", desc: "命令面板搜「工作台」直达全部视图与整理命令；设置 → 工作台按模块集中配置。" },
];

export class WelcomeGuideModal extends Modal {
	constructor(app: App, private readonly onOpenMenu?: () => void) {
		super(app);
	}

	onOpen(): void {
		applyModalLanguage(this, { size: "md" });
		const { contentEl, titleEl } = this;
		titleEl.setText("欢迎使用工作台");
		contentEl.empty();
		contentEl.addClass("wb-welcome");

		contentEl.createEl("p", {
			cls: "wb-welcome-lead",
			text: "三套能力收进了一个工作台。先记住三件事，其余随时可在命令面板搜「工作台：新手引导」重看：",
		});

		const list = contentEl.createDiv({ cls: "wb-welcome-steps" });
		for (const step of STEPS) {
			const row = list.createDiv({ cls: "wb-welcome-step" });
			row.createDiv({ cls: "wb-welcome-icon", attr: { "aria-hidden": "true" } });
			setIcon(row.lastElementChild as HTMLElement, step.icon);
			const body = row.createDiv({ cls: "wb-welcome-body" });
			body.createDiv({ cls: "wb-welcome-title", text: step.title });
			body.createDiv({ cls: "wb-welcome-desc", text: step.desc });
		}

		const foot = contentEl.createDiv({ cls: "wb-welcome-actions" });
		if (this.onOpenMenu) {
			foot.createEl("button", { text: "打开功能菜单", cls: "mod-cta" }).addEventListener("click", () => {
				this.close();
				// 等欢迎层关闭落栈后再开功能菜单，避免两个 Modal 同步叠开导致焦点/遮罩错位
				window.setTimeout(() => this.onOpenMenu?.(), 30);
			});
		}
		foot.createEl("button", { text: "知道了" }).addEventListener("click", () => this.close());
	}

	onClose(): void {
		this.contentEl.empty();
	}
}