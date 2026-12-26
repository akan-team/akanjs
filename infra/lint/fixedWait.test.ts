import { afterAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { GitRevision } from "@akanjs/devkit/workspace/gitRevision";
import { type FixedWaits, grownPast, readFixedWaits } from "./fixedWaitRecord";

const root = path.resolve(import.meta.dir, "../..");
const workspace = await realpath(await mkdtemp(path.join(tmpdir(), "akan-fixed-wait-")));

afterAll(async () => {
  await rm(workspace, { recursive: true, force: true });
});

//? `// @flag` marks each line the rule reports.
const source = `
const settle = (ms = 10) => new Promise((resolve) => setTimeout(resolve, ms));
const tick = async () => {
  await Bun.sleep(1);
};
const long = () => Bun.sleep(400);
test("waits", async () => {
  await Bun.sleep(20); // @flag
  expect(drawn).toBe(1);
  await settle(); // @flag
  await expect(read()).resolves.toEqual(["a"]);
  await settle(50); // @flag
  expect(text).toContain("a");
  await new Promise((resolve) => setTimeout(resolve, 5)); // @flag
  expect(text).toBeTruthy();
  await tick(); // @flag
  expect(drawn).toHaveBeenCalledTimes(2);
  await settle(0);
  expect(drawn).toBe(1);
  await settle(51);
  expect(drawn).toBe(1);
  await long();
  expect(drawn).toBe(1);
  await until(() => drawn === 1);
  expect(drawn).toBe(1);
  await Bun.sleep(20);
  expect(drawn).toBe(0);
  await Bun.sleep(20);
  expect(drawn).not.toBe(1);
  await Bun.sleep(20);
  expect(sent).toEqual([]);
  await Bun.sleep(20);
  expect(open).toBeNull();
  await Bun.sleep(20);
  press();
  expect(drawn).toBe(1);
});
`;

describe("repo/no-fixed-wait-before-expect", () => {
  test("reports a short fixed wait before something is expected, and none before nothing is", async () => {
    await Bun.write(path.join(workspace, "waits.test.ts"), source);
    await Bun.write(
      path.join(workspace, "bunfig.toml"),
      [
        "[lint]",
        `plugins = [${JSON.stringify(path.join(import.meta.dir, "repoLintPlugin.ts"))}]`,
        'categories = { correctness = "off" }',
        "[lint.rules]",
        '"repo/no-fixed-wait-before-expect" = "error"',
      ].join("\n"),
    );
    const proc = Bun.spawn([process.execPath, "lint", "--no-script", "-f", "json", "."], {
      cwd: workspace,
      stdout: "pipe",
      stderr: "inherit",
    });
    const [linted] = JSON.parse(await new Response(proc.stdout).text()) as {
      messages: { ruleId: string; line: number }[];
    }[];
    const reported = linted?.messages
      .filter(({ ruleId }) => ruleId === "repo/no-fixed-wait-before-expect")
      .map(({ line }) => line);
    const flagged = source.split("\n").flatMap((line, index) => (line.includes("// @flag") ? [index + 1] : []));
    expect(reported?.toSorted((left, right) => left - right)).toEqual(flagged);
  });

  test("a file that moves or splits takes its waits along, and the files that grew are named once the total did", () => {
    const recorded = { "a.test.ts": 2, "b.test.ts": 1 };
    expect(grownPast(recorded, { "moved.test.ts": 2, "b.test.ts": 1 })).toEqual([]);
    expect(grownPast(recorded, { "a.test.ts": 1, "a.split.test.ts": 1, "b.test.ts": 1 })).toEqual([]);
    expect(grownPast(recorded, { "a.test.ts": 2, "b.test.ts": 1, "new.test.ts": 1 })).toEqual(["new.test.ts"]);
    expect(grownPast(recorded, { "moved.test.ts": 3, "b.test.ts": 1 })).toEqual(["moved.test.ts"]);
  });

  test("the record names files that exist, and allows no more in all than where this branch left the default one", async () => {
    const recorded = await readFixedWaits();
    expect(Object.keys(recorded).filter((file) => !existsSync(path.join(root, file)))).toEqual([]);
    const git = new GitRevision(root);
    const { sha } = await git.forkPointOf(null);
    const before = sha && (await git.run(["show", `${sha}:infra/lint/fixedWaits.json`]));
    if (!before) return;
    expect(grownPast(JSON.parse(before) as FixedWaits, recorded)).toEqual([]);
  });
});
