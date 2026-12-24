import { existsSync } from "node:fs";
import path from "node:path";
import { fixedWaitsFile, readFixedWaits } from "./fixedWaitRecord";

/**
 * Lowers each entry of `infra/lint/fixedWaits.json` to the waits its test file still holds, and never raises one.
 *
 *   bun infra/lint/recordFixedWaits.ts
 *   bun infra/lint/recordFixedWaits.ts --all   records what every test file holds, for the branch that brings the
 *                                              record in: past that, `fixedWait.test.ts` refuses a raised entry
 */
type Waits = Record<string, number>;

const root = path.resolve(import.meta.dir, "../..");

const heldBy = async (targets: string[]) => {
  const held: Waits = {};
  if (!targets.length) return held;
  const proc = Bun.spawn([process.execPath, "lint", "--no-script", "--no-type-aware", "-f", "json", ...targets], {
    cwd: root,
    env: { ...process.env, AKAN_FIXED_WAITS: "all" },
    stdout: "pipe",
    stderr: "inherit",
  });
  const report = await new Response(proc.stdout).text();
  const { diagnostics } = JSON.parse(report.slice(report.indexOf("{"))) as {
    diagnostics: { code?: string; filename: string }[];
  };
  for (const { code, filename } of diagnostics) {
    const file = filename.replaceAll("\\", "/");
    if (code === "repo(no-fixed-wait-before-expect)") held[file] = (held[file] ?? 0) + 1;
  }
  return held;
};

const lowered = async (recorded: Waits) => {
  const held = await heldBy(Object.keys(recorded).filter((file) => existsSync(path.join(root, file))));
  return Object.fromEntries(Object.entries(recorded).map(([file, count]) => [file, Math.min(count, held[file] ?? 0)]));
};

const totalOf = (waits: Waits) => Object.values(waits).reduce((sum, count) => sum + count, 0);

const recorded = await readFixedWaits();
const waits = process.argv.includes("--all") ? await heldBy(["."]) : await lowered(recorded);
const entries = Object.entries(waits)
  .filter(([, count]) => count > 0)
  .sort(([left], [right]) => (left < right ? -1 : 1));
await Bun.write(fixedWaitsFile, `${JSON.stringify(Object.fromEntries(entries), null, 2)}\n`);
console.info(`${totalOf(recorded)} fixed waits recorded before, ${totalOf(waits)} now`);
