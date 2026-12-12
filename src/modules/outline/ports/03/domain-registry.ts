/**
 * S5 只读领域词表：跨插件 JOIN 走**同一 vault 的数据文件**，不戳对方内部字段。
 *
 * 「更好的仓库」S1 把词表独立落在 `.repo-dashboard/domains.json`（不进 data.json），
 * 本模块只 `exists` + `read`；读不到 / 损坏 → 返回空 Map，调用方降级显示 id，
 * **其余功能一律不受影响**（v5 排期 S5 降级要求）。
 * M3-44：默认根改惰性取（顶层常量早于 onload）；`DOMAIN_REGISTRY_DIR` 只留旧根标识。
 *
 * 零 obsidian import，用结构化 adapter 便于 node:test 覆盖。
 */
import { changelogCacheDir } from "../../../../core/paths/changelog-cache.ts";
export const DOMAIN_REGISTRY_DIR = ".repo-dashboard";
export const DOMAIN_REGISTRY_FILE = "domains.json";

export interface DomainRegistryEntry {
    id: string;
    name: string;
    disabled?: boolean;
    mergedInto?: string;
    aliases?: string[];
}

export type RegistryMap = Map<string, DomainRegistryEntry>;

export interface RegistryReadAdapter {
    exists(path: string): Promise<boolean>;
    read(path: string): Promise<string>;
}

export function parseDomainRegistry(raw: unknown): RegistryMap {
    const out: RegistryMap = new Map();
    const obj = raw as { domains?: unknown } | null;
    const arr = Array.isArray(obj?.domains) ? obj.domains : [];
    for (const item of arr) {
        const d = item as Partial<DomainRegistryEntry> | null;
        if (!d || typeof d.id !== "string" || typeof d.name !== "string") continue;
        const id = d.id.trim();
        const name = d.name.trim();
        if (!id || !name) continue;
        out.set(id, {
            id,
            name,
            disabled: !!d.disabled,
            mergedInto: typeof d.mergedInto === "string" ? d.mergedInto : undefined,
            aliases: Array.isArray(d.aliases) ? d.aliases.filter((a): a is string => typeof a === "string") : [],
        });
    }
    return out;
}

export async function loadDomainRegistry(
    adapter: RegistryReadAdapter,
    dir?: string,
): Promise<RegistryMap> {
    const path = `${(dir || changelogCacheDir()).replace(/\/+$/, "")}/${DOMAIN_REGISTRY_FILE}`;
    try {
        if (!(await adapter.exists(path))) return new Map();
        return parseDomainRegistry(JSON.parse(await adapter.read(path)));
    } catch {
        return new Map();
    }
}

/** 合并过的领域归到最终目标，防止出现「已合并」这一独立桶。 */
export function resolveDomainId(id: string, reg: RegistryMap): string {
    let cur = reg.get(id);
    const seen = new Set<string>();
    while (cur?.mergedInto && !seen.has(cur.id)) {
        seen.add(cur.id);
        cur = reg.get(cur.mergedInto);
    }
    return cur?.id ?? id;
}

/** 读不到词表时降级显示 id，绝不把「未归领域」误标成已停用。 */
export function domainNameOf(id: string, reg: RegistryMap): string {
    if (!reg.size) return id;
    return reg.get(resolveDomainId(id, reg))?.name ?? id;
}
