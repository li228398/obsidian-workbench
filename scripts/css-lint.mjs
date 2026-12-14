import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, extname } from "node:path";
import postcss from "postcss";

const roots = ["src"];
const files = [];
function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p);
    else if (extname(p) === ".css") files.push(p);
  }
}
for (const root of roots) walk(root);

let bad = 0;
for (const file of files) {
  try {
    postcss.parse(readFileSync(file, "utf8"), { from: file });
  } catch (error) {
    bad += 1;
    console.log(`${file}:${error.line}:${error.column} ${error.reason}`);
  }
}
console.log(`scanned ${files.length} files, bad ${bad}`);
process.exitCode = bad > 0 ? 1 : 0;
