// 薄壳：真正的装配已经拆进 `host/` 目录（M3-17A）。
//
// 保留这个文件是为了**不动所有引用方**（`changelog/index.ts` 等写的是 `./host.ts`），
// 也让"装配层在哪"只有一个答案。要看实现请进 `host/index.ts`；
// 要加字段进 `host/state-fields.ts`，要加域方法进 `host/<域>.ts`。

export * from "./host/index.ts";
