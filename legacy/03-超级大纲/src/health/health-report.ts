/**
 * 体检报告落笔记的纯逻辑层（3.0 序 8，2026-11-17）。零 Obsidian 依赖、可单测。
 *
 * 需求（自用版方案 §排期第 8 项只有一句）："体检报告落成笔记，导出成 Bases 可查属性"。
 * 含糊项自己定的方案：
 *
 * 1. frontmatter 用**稳定英文标量字段**给 Bases 查——真实库 5 个 .base 样例都是查标量
 *    （`性质 == "word"` / `file.mtime`），中文 property 名与嵌套对象在 Bases 里不稳。
 *    五项比率存 0~1 小数（`*_ratio`），另附分子/分母/新增，Bases 能直接排序、筛选、做趋势。
 * 2. `health-report: true` 是**专用标记**，供自指过滤（见 heading-index / health-service）：
 *    报告笔记若被下次体检扫进去，重复率/结构率会把自己算进去，越体检越脏。
 * 3. 正文是人类可读的中文摘要（复用 summarizeMetric 的口径），frontmatter 是机器查的——
 *    一份笔记，两种读者。
 *
 * 字段命名契约（一旦发布就不能改，否则用户存的 .base 查询全废）：
 *   health-report: true / health-version / checked-at / checked-at-unix
 *   duplicate-ratio ... low-score-ratio（0~1）
 *   duplicate-num / duplicate-den / duplicate-added ...（分子/分母/新增）
 *   issues-total / issues-high / issues-medium / issues-low / fixed-total / vault-files
 */

import {
    HealthSnapshot,
    METRIC_KEYS,
    summarizeMetric,
} from "./health-snapshot";
import { MetricKey } from "./issue";

/** 报告笔记的 frontmatter 标记——自指过滤必须认这个键（单一真源） */
export const HEALTH_REPORT_MARK = "health-report";

/** 报告默认落盘目录（库根，常规目录，Bases 可索引；靠 frontmatter 标记做自指过滤） */
export const HEALTH_REPORT_FOLDER = "_体检报告";

/** 自指过滤的真源判定：cache 的 frontmatter 带 health-report: true 就是报告笔记。
 *  接受最小形状，不 import Obsidian 的 CachedMetadata，保持本文件零依赖。 */
export function isHealthReportCache(cache: { frontmatter?: Record<string, unknown> | null } | null | undefined): boolean {
    return cache?.frontmatter?.[HEALTH_REPORT_MARK] === true;
}

/** 把 metric key 转成 frontmatter 字段名：dangling-anchor → dangling-anchor-ratio */
const field = (key: MetricKey, suffix: string): string => `${key}-${suffix}`;

/** 保守地转义 YAML 标量（报告字段都是数字/布尔/ISO 串，标题正文不进 frontmatter） */
const scalar = (v: string): string => JSON.stringify(v);

/**
 * 生成报告笔记的 frontmatter（不含 `---` 包裹）。
 * @param vaultFiles 体检时分母文件数（可选，来自快照无此字段，调用方可传；不传写 0）
 */
export function buildHealthReportFrontMatter(
    snap: HealthSnapshot,
    vaultFiles = 0
): string[] {
    const L: string[] = [];
    L.push(`${HEALTH_REPORT_MARK}: true`);
    L.push(`health-version: ${Number(snap.version) || 0}`);
    const iso = new Date(snap.at).toISOString();
    L.push(`checked-at: ${scalar(iso)}`);
    L.push(`checked-at-unix: ${Number(snap.at) || 0}`);

    for (const key of METRIC_KEYS) {
        const m = snap.metrics[key];
        const f = snap.flow[key];
        L.push(`${field(key, "ratio")}: ${Number((m?.ratio ?? 0).toFixed(4))}`);
        L.push(`${field(key, "num")}: ${Number(m?.numerator ?? 0)}`);
        L.push(`${field(key, "den")}: ${Number(m?.denominator ?? 0)}`);
        L.push(`${field(key, "added")}: ${Number(f?.added ?? 0)}`);
    }

    const sev = { high: 0, medium: 0, low: 0 };
    for (const issue of snap.issues) {
        if (issue.severity === "high" || issue.severity === "medium" || issue.severity === "low") {
            sev[issue.severity]++;
        }
    }
    L.push(`issues-total: ${snap.issues.length}`);
    L.push(`issues-high: ${sev.high}`);
    L.push(`issues-medium: ${sev.medium}`);
    L.push(`issues-low: ${sev.low}`);
    L.push(`fixed-total: ${snap.fixed.length}`);
    L.push(`vault-files: ${Number(vaultFiles) || 0}`);
    return L;
}

/** 生成报告正文（人类可读）：五项摘要 + 各严重度问题清单 + 已修复 */
export function buildHealthReportBody(snap: HealthSnapshot): string {
    const L: string[] = [];
    L.push("# 大纲体检报告");
    L.push("");
    L.push(`体检时间：${new Date(snap.at).toLocaleString("zh-CN")}`);
    L.push("");
    L.push("## 五项指标");
    L.push("");
    for (const key of METRIC_KEYS) {
        L.push(`- ${summarizeMetric(snap, key)}`);
    }
    L.push("");
    L.push("## 待处理问题");
    L.push("");
    if (snap.issues.length === 0) {
        L.push("本次没有待处理问题。");
    } else {
        const sevName = { high: "高", medium: "中", low: "低" } as const;
        for (const issue of snap.issues) {
            const loc = issue.path ? `（${issue.path}${issue.line !== undefined ? `:${issue.line + 1}` : ""}）` : "";
            L.push(`- [ ] [${sevName[issue.severity]}] ${issue.title}${loc}`);
        }
    }
    L.push("");
    L.push("## 已修复");
    L.push("");
    if (snap.fixed.length === 0) {
        L.push("本次没有新修复的问题。");
    } else {
        for (const f of snap.fixed) L.push(`- [x] ${f.title}`);
    }
    L.push("");
    return L.join("\n");
}

/** 生成完整报告笔记（frontmatter + 正文），供 vault.create 直接写 */
export function buildHealthReportNote(snap: HealthSnapshot, vaultFiles = 0): string {
    return ["---", ...buildHealthReportFrontMatter(snap, vaultFiles), "---", "", buildHealthReportBody(snap)].join("\n");
}
