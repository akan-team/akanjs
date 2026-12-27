import { afterAll, expect, test } from "bun:test";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const workspace = await realpath(await mkdtemp(path.join(tmpdir(), "akan-counted-until-")));

afterAll(async () => {
  await rm(workspace, { recursive: true, force: true });
});

const waits = `
await until(() => heard.length); // @flag
await until(async () => (await rows()).length); // @flag
await until(() => { sweep(); return open.size; }, 500); // @flag
await until(() => heard.length > 0);
await until(() => !heard.length);
await until(() => heard[0]);
await until(() => box.width);
`;

const reportedIn = async (name: string, source: string) => {
  await Bun.write(path.join(workspace, name, "wait.ts"), source);
  await Bun.write(
    path.join(workspace, name, "bunfig.toml"),
    [
      "[lint]",
      `plugins = [${JSON.stringify(path.join(import.meta.dir, "repoLintPlugin.ts"))}]`,
      'categories = { correctness = "off" }',
      "[lint.rules]",
      '"repo/no-count-in-until" = "error"',
    ].join("\n"),
  );
  const proc = Bun.spawn([process.execPath, "lint", "--no-script", "-f", "json", "."], {
    cwd: path.join(workspace, name),
    stdout: "pipe",
    stderr: "inherit",
  });
  const [linted] = JSON.parse(await new Response(proc.stdout).text()) as { messages: { line: number }[] }[];
  return (linted?.messages ?? []).map(({ line }) => line).toSorted((one, other) => one - other);
};

const flaggedIn = (source: string) =>
  source.split("\n").flatMap((line, index) => (line.includes("// @flag") ? [index + 1] : []));

test("repo/no-count-in-until names a wait that 0 ends, and passes one that compares", async () => {
  const source = `import { until } from "akanjs/test";${waits}`;
  expect(await reportedIn("shared", source)).toEqual(flaggedIn(source));
});

test("repo/no-count-in-until knows the framework's own import, and leaves another helper of that name alone", async () => {
  const own = `import { until } from "../../test/until";${waits}`;
  expect(await reportedIn("own", own)).toEqual(flaggedIn(own));
  expect(await reportedIn("other", `const until = async (holds: () => unknown) => {};${waits}`)).toEqual([]);
});
