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

const STEPS: readonly Step[] = [
	{ icon: "layout-grid", title: "侧栏网格图标 = 功能菜单", desc: "点击左侧边栏的网格图标，一次看到全部视图与功能入口；也可在命令面板搜「工作台：功能菜单」。" },
	{ icon: "panels-top-left", title: "视图切换条随手切", desc: "任意工作台视图顶部都有切换条，按「模块 / 分组」排列，点击即可跳到其它视图；向下滚动时自动收起，向上滚动或回到顶部时出现。" },
	{ icon: "command", title: "命令面板搜「工作台」", desc: "所有视图打开命令、排版整理、体检与诊断命令都带「工作台」或模块名前缀，输入关键词即可直达。" },
	{ icon: "settings", title: "设置页集中配置", desc: "设置 → 工作台，按模块分组展示编号、块操作、排版整理、文件浏览器增强等开关，默认值均已按保守策略设好。" },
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
			text: "这个插件把「更好的仓库 / 知识花园 / 超级大纲」三套能力收进了一个工作台。先记住三个入口就够了：",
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

		contentEl.createEl("p", {
			cls: "wb-welcome-foot-note",
			text: "随时可在命令面板执行「工作台：新手引导」重新打开本页。",
		});

		const foot = contentEl.createDiv({ cls: "wb-welcome-actions" });
		foot.createEl("button", { text: "知道了", cls: "mod-cta" }).addEventListener("click", () => this.close());
		if (this.onOpenMenu) {
			foot.createEl("button", { text: "打开功能菜单看看" }).addEventListener("click", () => {
				this.close();
				// 等欢迎层关闭落栈后再开功能菜单，避免两个 Modal 同步叠开导致焦点/遮罩错位
				window.setTimeout(() => this.onOpenMenu?.(), 30);
			});
		}
	}

	onClose(): void {
		this.contentEl.empty();
	}
}