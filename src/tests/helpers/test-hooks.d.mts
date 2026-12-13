/**
 * @param {{ stubCodemirror?: boolean }} [opts]
 *   `stubCodemirror`：把 `@codemirror/state` / `@codemirror/view` 换成空壳替身
 *   （原因见 `codemirror-stub.mjs` 文件头）。默认不开。
 */
export function installTestHooks(opts?: { stubCodemirror?: boolean }): void;
