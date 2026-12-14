import fs from "node:fs";

const files = [
  "src/modules/knowledge/ports/02/GrowthTrajectoryView.css",
  "src/modules/knowledge/ports/02/HealthCenterView.css",
  "src/modules/knowledge/ports/02/LighthouseSidebarView.css",
  "src/modules/knowledge/ports/02/MemoryEcoView.css",
  "src/modules/knowledge/ports/02/MineView.css",
];

for (const file of files) {
  const lines = fs.readFileSync(file, "utf8").split("\n");
  let depth = 0;
  console.log(`\n=== ${file}`);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const before = depth;
    if (/^\s*@(media|supports|keyframes|layer)/.test(line)) {
      console.log(`${i + 1}\tdepth=${before}\t${line.trim()}`);
    }
    for (const ch of line.replace(/\/\*[\s\S]*?\*\//g, "")) {
      if (ch === "{") depth += 1;
      if (ch === "}") depth -= 1;
    }
    if (depth < 0) {
      console.log(`NEG ${i + 1}\tdepth=${depth}\t${line.trim()}`);
      depth = 0;
    }
  }
  console.log(`EOF depth ${depth}`);
}
