import { rmSync } from "node:fs";

rmSync("dist", { recursive: true, force: true });
const result = await Bun.build({
  entrypoints: ["./index.html"],
  outdir: "dist",
  target: "browser",
  compile: true,
} as Parameters<typeof Bun.build>[0]);
if (!result.success) {
  for (const message of result.logs) console.error(message);
  process.exit(1);
}
