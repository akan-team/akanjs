import path from "node:path";
import { type FixedWaits, fixedWaitsFile, grownPast, readFixedWaits, totalOf } from "./fixedWaitRecord";

/**
 * Writes the fixed waits each test file holds to `infra/lint/fixedWaits.json`, as long as their total has not grown.
 *
 *   bun infra/lint/recordFixedWaits.ts
 *   bun infra/lint/recordFixedWaits.ts --all   a total that grew too, for the branch that brings the record in: past
 *                                              that, `fixedWait.test.ts` refuses one
 */
const root = path.resolve(import.meta.dir, "../..");

const heldWaits = async () => {
  const held: FixedWaits = {};
  const proc = Bun.spawn([process.execPath, "lint", "--no-script", "--no-type-aware", "-f", "json", "."], {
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

const recorded = await readFixedWaits();
const held = await heldWaits();
const grown = process.argv.includes("--all") ? [] : grownPast(recorded, held);
if (grown.length) {
  console.error(
    `${totalOf(held)} fixed waits, and ${totalOf(recorded)} are recorded: nothing is written. These hold more than their entry:\n${grown.join("\n")}`,
  );
  process.exit(1);
}
const entries = Object.entries(held).sort(([left], [right]) => (left < right ? -1 : 1));
await Bun.write(fixedWaitsFile, `${JSON.stringify(Object.fromEntries(entries), null, 2)}\n`);
console.info(`${totalOf(recorded)} fixed waits recorded before, ${totalOf(held)} now`);
