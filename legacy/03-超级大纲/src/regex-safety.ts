/**
 * 用户自填正则的安全编译（ReDoS 防护）。
 *
 * 背景：`ignoreTitlePatterns` / `excludeRegexPatterns` / 文件夹与文件通配
 * 都允许用户输入**任意正则**。像 `(a+)+$` 这类写法存在"灾难性回溯"，
 * 匹配时耗时随输入长度指数级增长，足以把 Obsidian 卡死（无法用 try/catch 中断，
 * JS 的正则一旦开始回溯就无法被打断，只能从源头拒绝）。
 *
 * 策略：编译前做静态检测，命中典型危险特征就**拒绝编译**（返回 null），
 * 由调用方跳过该规则并提示用户。宁可少一条忽略规则，也不能让整个应用挂掉。
 */

/** 检测"灾难性回溯"高危特征：对内部含量词（或含备选分支）的分组再施加量词 */
export function isDangerousRegex(src: string): boolean {
    if (!src) return false;

    // 1) 嵌套量词：分组内部已有 + * {n,m}，分组外又跟 + * {n,m}
    //    典型：(a+)+、(a*)*、(a|b)+、(\w+\s*)+
    const groupRe = /\(([^()]*)\)\s*(?:[+*]|\{\d+,?\d*\})/g;
    let m: RegExpExecArray | null;
    while ((m = groupRe.exec(src)) !== null) {
        const inner = m[1] ?? "";
        // 内含量词 → 高危
        if (/[+*]|\{\d+,?\d*\}/.test(inner)) return true;
        // 内含备选分支且外层又有量词 → 高危（分支可重叠回溯）
        if (inner.includes("|")) return true;
    }

    // 2) 连续叠加量词：a++、a*+、a+* 之类（书写错误或刻意构造）
    if (/[+*]\s*[+*]/.test(src)) return true;

    // 3) 超长正则：本身不必然 ReDoS，但回溯风险随长度急增，直接拒绝
    if (src.length > 500) return true;

    return false;
}

/**
 * 安全编译用户正则。
 * @returns 编译好的 RegExp；语法非法或存在 ReDoS 高危特征时返回 null
 */
export function safeCompileUserRegex(src: string, flags = "i"): RegExp | null {
    const trimmed = (src ?? "").trim();
    if (!trimmed) return null;
    if (isDangerousRegex(trimmed)) return null;
    try {
        return new RegExp(trimmed, flags);
    } catch {
        return null; // 语法非法
    }
}
