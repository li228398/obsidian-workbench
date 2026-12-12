/**
 * 文件写锁：串行化同一文件的「读-改-写」，避免并发写互相覆盖。
 *
 * 为什么需要：Obsidian 的 `vault.process` 本质也是 read-modify-write，它只保证
 * "读和写之间不被别人插进来"这一步由 Obsidian 做，**不能**解决本插件内部两个
 * 入口同时改同一文件（如横幅删除 + 用户编辑保存）导致的交错覆盖。这里按文件路径
 * 串行化，从根源消除交错。
 *
 * ⚠️ 不可重入：同一路径的锁内再调同一路径的锁会死等。调用前先确认没有嵌套。
 */
const locks = new Map<string, Promise<void>>();

export function withFileWriteLock<T>(filePath: string, fn: () => Promise<T>): Promise<T> {
    const prev = locks.get(filePath) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((res) => {
        release = res;
    });
    // prev.then(fn, fn)：前一个任务失败也要继续排队，不能因为一次抛错把整条队列卡死
    const run = prev.then(fn, fn).finally(() => release());
    locks.set(filePath, gate);
    // 队列走完就把表项清掉，避免长时间用下来按路径无限累积
    void gate.then(() => {
        if (locks.get(filePath) === gate) locks.delete(filePath);
    });
    return run;
}
