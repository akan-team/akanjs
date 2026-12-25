import { describe, expect, test } from "bun:test";
import path from "node:path";
import { makeCliTempWorkspace, tempRoots, writeText } from "../test/testHelpers";

const track = tempRoots();

const checkCommand = [
  "class CheckCommand extends command('check', ({ public: target }) => ({",
  "  check: target({ desc: 'checks', stdio: true })",
  "    .arg('files', String, { multiple: true })",
  "    .option('fix', Boolean, { default: true })",
  "    .option('live', Boolean, { default: false })",
  "    .option('max', Number, { default: 20 })",
  "    .option('note', String, { nullable: true })",
  "    .option('json', Boolean, { default: false })",
  "    .exec(async function (files, fix, live, max, note, json) {",
  "      process.stdout.write(JSON.stringify({ files, fix, live, max, note, json, verbose: Executor.verbose }));",
  "    }),",
  "})) {}",
];

const cliOf = async () => {
  const { root } = track(await makeCliTempWorkspace());
  await writeText(path.join(root, "package.json"), '{ "name": "repo", "version": "1.0.0" }\n');
  await writeText(path.join(root, "tsconfig.json"), "{}\n");
  const entry = path.join(root, "cli.ts");
  await writeText(
    entry,
    [
      `import { command, runCommands } from ${JSON.stringify(path.join(import.meta.dir, "index.ts"))};`,
      `import { Executor } from ${JSON.stringify(path.join(import.meta.dir, "../executors/index.ts"))};`,
      ...checkCommand,
      "await runCommands(CheckCommand);",
      "",
    ].join("\n"),
  );
  return async (...words: string[]) => {
    const proc = Bun.spawn(["bun", entry, "check", ...words], {
      cwd: root,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    return { stdout, stderr, code };
  };
};

const readBy = (ran: { stdout: string }) => JSON.parse(ran.stdout) as { [name: string]: unknown };

describe("a boolean option", () => {
  test("is on when a word other than true or false follows it, and that word stays an argument", async () => {
    const check = await cliOf();
    expect(readBy(await check("--live", "shop"))).toMatchObject({ files: ["shop"], live: true });
    expect(readBy(await check("-l", "shop", "--no-fix", "web"))).toMatchObject({
      files: ["shop", "web"],
      live: true,
      fix: false,
    });
    expect(readBy(await check("-lj", "shop"))).toMatchObject({ files: ["shop"], live: true, json: true });
    expect(readBy(await check("--verbose", "shop"))).toMatchObject({ files: ["shop"], verbose: true });
  }, 60_000);

  test("takes true or false, spaced, joined by = or glued to its letter", async () => {
    const check = await cliOf();
    expect(readBy(await check("shop", "--fix", "false", "--live=true"))).toMatchObject({
      files: ["shop"],
      fix: false,
      live: true,
    });
    expect(readBy(await check("-f", "false", "shop", "-ltrue"))).toMatchObject({
      files: ["shop"],
      fix: false,
      live: true,
    });
    expect(readBy(await check("--verbose", "false", "shop"))).toMatchObject({ files: ["shop"], verbose: false });
  }, 60_000);

  test("leaves alone the value of another option and what follows --", async () => {
    const check = await cliOf();
    expect(readBy(await check("--note", "--live", "shop"))).toMatchObject({
      files: ["shop"],
      note: "--live",
      live: false,
    });
    expect(readBy(await check("--", "--live", "shop"))).toMatchObject({ files: ["--live", "shop"], live: false });
  }, 60_000);

  test("refuses another way to say yes or no with exit 2, as `--live no` must not turn it on", async () => {
    const check = await cliOf();
    for (const [words, value] of [
      [["shop", "--live", "no"], "no"],
      [["shop", "--live", "False"], "False"],
      [["shop", "--live", "1"], "1"],
      [["shop", "--live=shop"], "shop"],
      [["shop", "--live="], ""],
    ] as const) {
      const refused = await check(...words);
      expect(refused.code).toBe(2);
      expect(refused.stdout).toContain(`option '--live' takes true or false, not '${value}'.`);
      expect(refused.stdout).not.toContain('"files"');
    }
    const verbose = await check("shop", "--verbose=2");
    expect([verbose.code, verbose.stdout.includes("option '--verbose' takes true or false, not '2'.")]).toEqual([
      2,
      true,
    ]);
  }, 60_000);
});

describe("a number option", () => {
  test("refuses what is not a number with exit 2, in the JSON answer too", async () => {
    const check = await cliOf();
    expect(readBy(await check("--max", "0", "shop"))).toMatchObject({ max: 0 });
    expect(readBy(await check("--max=-1.5"))).toMatchObject({ max: -1.5 });
    for (const value of ["abc", "10s", ""]) {
      const refused = await check("shop", "--max", value);
      expect(refused.code).toBe(2);
      expect(refused.stdout).toContain(`option '--max' takes a number, not '${value}'.`);
    }
    const json = await check("--max", "abc", "--json");
    expect(JSON.parse(json.stdout)).toEqual({
      ok: false,
      code: "usage",
      error: "option '--max' takes a number, not 'abc'.",
    });
  }, 60_000);
});
