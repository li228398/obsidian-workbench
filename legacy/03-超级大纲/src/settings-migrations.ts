/**
 * 设置数据的**版本化迁移框架**（3.0 序 4，2026-11-17）。
 *
 * 为什么要有这一层（改前先读）：
 * 2026-11-17 之前，历史迁移是一个个散在 `main.loadSettings()` 里的 `if`（`sectionScoreDisplay`
 * 三档转双开关、`ignoredTitles` 转 `ignoredHeadings`），每加一项设置就多一行，两个后果：
 * 1. **无法知道用户的 data.json 停在哪一版** —— 想清理旧键、想批量改历史数据时只能在代码里猜；
 * 2. 迁移与「每次启动都要做的归一化」混在一起（字号数组 / 层级 / 条数上限），改一处容易碰另一处。
 *
 * 本层只负责**一次性、有先后、可重入**的历史搬迁；每次启动都要跑的值域归一化仍留在
 * `loadSettings()` 里（那不是"版本差异"，是"防止 data.json 被改坏"）。
 *
 * 三条铁律（改动前请先读，测试里逐条钉住）：
 * 1. **绝不抛错**：一份坏 data.json 不该让插件加载失败。迁移失败只记录并**停在失败点**，
 *    下次启动重试；版本号只前进、不回退。
 * 2. **绝不下探到更高版本**：`schemaVersion > CURRENT` 时一个迁移都不跑、版本号也不改写
 *    （用户可能临时装回旧版插件，旧版不能把新版数据改坏）。
 * 3. **绝不删未知键**：只动迁移明确处理的键，用户手改的其它键原样保留。
 *
 * 新增迁移的方式：在 `SETTINGS_MIGRATIONS` 末尾追加 `{ to: CURRENT + 1, title, run }`，
 * 同时把 `CURRENT_SETTINGS_SCHEMA` 加一。**已发布的迁移永不再删**——删掉就等于把老用户
 * 永久留在旧结构上（护栏测试会拦 `to` 不连续 / 顺序错乱）。
 *
 * 为什么 `schemaVersion` 不进 `HeadingDuplicateSettings`：它是**数据文件元信息**，不是用户设置。
 * 进设置对象会一路飘到设置面板、`DEFAULT_SETTINGS`、恢复默认值逻辑里，还会让设置项数量 +1
 * （3.0 方案的验收口径是"设置项不增加"）。所以它只在 raw data 层读写。
 */

/** 持久化的设置数据（`data.json` 反序列化后的对象，未经默认值合并）。 */
export type SettingsData = Record<string, unknown>;

/** 字段名：`data.json` 里的版本号键。 */
export const SCHEMA_VERSION_KEY = "schemaVersion";

/**
 * 当前代码期望的数据版本。
 * ⚠️ 与插件版本号（`manifest.json` 的 `2026.11.17`）毫无关系，只跟"设置结构变过几次"有关。
 */
export const CURRENT_SETTINGS_SCHEMA = 1;

export interface SettingsMigration {
    /** 迁移完成后数据所处的版本号；必须严格递增。 */
    to: number;
    /** 一句话说明为什么需要这次迁移（日志与排查时能看懂，不必回读代码）。 */
    title: string;
    /** 就地修改传入的数据对象。抛错会被上层捕获，版本停在本次迁移之前。 */
    run(data: SettingsData): void;
}

export interface SettingsMigrationResult {
    /** 迁移后的数据（新对象，入参不被修改）。 */
    data: SettingsData;
    /** 迁移前读到的版本号（缺失 / 坏值一律当 0）。 */
    from: number;
    /** 迁移后应记录在 `data.json` 里的版本号；失败时会小于 `CURRENT_SETTINGS_SCHEMA`。 */
    to: number;
    /** 实际跑过的迁移标题（按顺序），用于日志。 */
    applied: string[];
    /** 迁移失败信息（只有第一条，后续不再执行）。 */
    error: { title: string; message: string } | null;
    /** 数据来自更高版本（用户装回了旧版插件），本次什么都没动。 */
    downgraded: boolean;
    /** 是否需要把结果写回 `data.json`（版本前进了才需要，避免每次启动都写盘）。 */
    needsWrite: boolean;
}

function isPlainRecord(v: unknown): v is SettingsData {
    return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * 读取版本号：只接受非负有限数字（以及 `"3"` 这种手改成的数字字符串）。
 * 缺失 / `null` / 布尔 / 空串 / 负数 / 非数字 → 0（= 从最老的迁移开始跑）。
 */
export function readSchemaVersion(raw: unknown): number {
    if (typeof raw === "number") {
        return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
    }
    if (typeof raw === "string" && raw.trim() !== "") {
        const n = Number(raw.trim());
        return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
    }
    return 0;
}

/**
 * 全部历史迁移，按 `to` 升序。
 *
 * 第 1 版收编的是 2026-11-17 之前散在 `loadSettings()` 里的两段历史迁移，行为与旧代码一致，
 * 只有一处**收紧**（见下方注释）：新版键已存在时不再被旧版键覆盖。
 */
export const SETTINGS_MIGRATIONS: readonly SettingsMigration[] = [
    {
        to: 1,
        title: "收编历史迁移：章节评分三档 → 面板/编辑器双开关；ignoredTitles → ignoredHeadings",
        run(data: SettingsData): void {
            // (1) 2026-11-10 之前：章节评分只有一个三档字段 sectionScoreDisplay。
            // 旧值 always（常显）→ 编辑器内保留常显；hover / hidden → 编辑器内不显示。
            if (Object.prototype.hasOwnProperty.call(data, "sectionScoreDisplay")) {
                const legacy = data.sectionScoreDisplay;
                // 收紧点：新版键已经存在时以新版键为准（旧代码会无条件覆盖）。
                // 现实中不会同时出现（新版代码不再写旧键），但手改过 data.json 的库可能两键并存。
                if (data.sectionScoreInline === undefined) {
                    data.sectionScoreInline = legacy === "always";
                }
                // 旧键必须删掉：留着会让「这段迁移是否跑过」变得不可判断，也会被下次保存原样写回。
                delete data.sectionScoreDisplay;
            }

            // (2) 大纲收藏：旧版只存忽略标题的字符串列表 ignoredTitles，
            // 现以 ignoredHeadings（带文件作用域的结构体）为唯一真源，ignoredTitles 只是派生兼容字段。
            const headings = data.ignoredHeadings;
            if (Array.isArray(headings) && headings.length > 0) return;
            const titles = data.ignoredTitles;
            if (!Array.isArray(titles) || titles.length === 0) return;
            const now = Date.now();
            data.ignoredHeadings = titles
                .filter((t): t is string => typeof t === "string" && t.trim() !== "")
                .map((t) => ({
                    target: t,
                    original: t,
                    coreTitle: t,
                    filePath: "",
                    scope: "global" as const,
                    ignoredAt: now,
                }));
        },
    },
];

/**
 * 跑迁移。纯函数：入参不被修改，异常不外抛。
 *
 * @param raw `data.json` 反序列化结果（任意类型，坏数据当空对象）
 * @param migrations 迁移清单（测试注入用；默认走 `SETTINGS_MIGRATIONS`）
 * @param current 当前版本（测试注入用；默认 `CURRENT_SETTINGS_SCHEMA`）
 */
export function runSettingsMigrations(
    raw: unknown,
    migrations: readonly SettingsMigration[] = SETTINGS_MIGRATIONS,
    current: number = CURRENT_SETTINGS_SCHEMA
): SettingsMigrationResult {
    const data: SettingsData = isPlainRecord(raw) ? { ...raw } : {};
    const from = readSchemaVersion(data[SCHEMA_VERSION_KEY]);
    const result: SettingsMigrationResult = {
        data,
        from,
        to: from,
        applied: [],
        error: null,
        downgraded: false,
        needsWrite: false,
    };

    // 铁律 2：数据比代码新 —— 一个都不跑，版本号也不降（否则装回旧版会把新版数据改坏）
    if (from > current) {
        result.downgraded = true;
        return result;
    }

    const ordered = [...migrations].sort((a, b) => a.to - b.to);
    let reached = from;
    for (const m of ordered) {
        if (m.to <= reached) continue;
        try {
            m.run(data);
        } catch (e) {
            // 铁律 1：停在失败点之前，下次启动从 reached 重试（已成功的迁移不会重跑）
            result.error = {
                title: m.title,
                message: e instanceof Error ? e.message : String(e),
            };
            break;
        }
        reached = m.to;
        result.applied.push(m.title);
    }

    // 没有迁移要跑但版本落后（理论上不会：`to` 必须连续到 CURRENT，护栏测试钉住）→ 直接对齐
    if (!result.error && reached < current) reached = current;

    result.to = reached;
    if (reached !== from) {
        data[SCHEMA_VERSION_KEY] = reached;
        result.needsWrite = true;
    }
    return result;
}
