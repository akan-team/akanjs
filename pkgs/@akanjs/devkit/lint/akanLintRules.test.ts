import { afterAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, realpath, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { TestFolders } from "../test/testHelpers";
import { akanLintPlugin } from "./plugin";

//? A fixture marks each line its rule reports (`// @flag` an error, `// @warn` a warning) and each line it must leave
//? (`// @ok`). Every case is written into one workspace and linted by one `bun lint` with only the akan plugin loaded;
//? an override per fixture folder turns on that fixture's rules alone, so the preset's path scoping is not tested here.
const lintDir = import.meta.dir;
const fixturesDir = path.join(lintDir, "__fixtures__");
const pluginPath = path.join(lintDir, "plugin/index.ts");

//? A rule id has one severity, so a fixture folder covering two tiers names both ids.
const tierRulesOf: Record<string, string[] | undefined> = {
  "no-daisyui-legacy-class": ["no-daisyui-color-slot", "no-daisyui-legacy-class"],
  "no-inline-color": ["no-inline-color", "no-attribute-color"],
  "no-throw-raw-error": ["no-throw-raw-error", "no-construct-raw-error"],
};

type FixtureKind = "bad" | "good";

interface FixtureMeta {
  path?: string;
  expect?: "lines" | "file";
}

interface FixtureCase {
  rule: string;
  name: string;
  dir: string;
  meta: FixtureMeta;
}

interface LintMessage {
  ruleId: string | null;
  severity: 1 | 2;
  message: string;
  line: number;
}

interface LintResult {
  filePath: string;
  messages: LintMessage[];
}

const rules: Record<string, (typeof akanLintPlugin.rules)[keyof typeof akanLintPlugin.rules] | undefined> =
  akanLintPlugin.rules;
const ruleIdsOf = (fixture: FixtureCase) => tierRulesOf[fixture.rule] ?? [fixture.rule];

const collectCases = async (): Promise<FixtureCase[]> => {
  const cases: FixtureCase[] = [];
  const walk = async (dir: string, rule: string, name: string) => {
    const entries = await readdir(dir, { withFileTypes: true });
    if (entries.some((entry) => entry.isFile() && entry.name.startsWith("bad."))) {
      const metaPath = path.join(dir, "fixture.json");
      const meta = existsSync(metaPath) ? (JSON.parse(await readFile(metaPath, "utf-8")) as FixtureMeta) : {};
      cases.push({ rule, name: name || rule, dir, meta });
    }
    for (const entry of entries.filter((entry) => entry.isDirectory()))
      await walk(path.join(dir, entry.name), rule, `${rule}/${entry.name}`);
  };
  for (const entry of (await readdir(fixturesDir, { withFileTypes: true })).filter((entry) => entry.isDirectory()))
    await walk(path.join(fixturesDir, entry.name), entry.name, "");
  return cases.sort((left, right) => left.name.localeCompare(right.name));
};

const sourceName = (fixture: FixtureCase, kind: FixtureKind) => {
  const target = fixture.meta.path;
  if (!target) return { read: `${kind}.tsx`, write: `${kind}.tsx` };
  return { read: `${kind}${path.extname(target)}`, write: target };
};

const readFixture = async (fixture: FixtureCase, kind: FixtureKind) =>
  await readFile(path.join(fixture.dir, sourceName(fixture, kind).read), "utf-8");

const writtenPath = (fixture: FixtureCase, kind: FixtureKind) =>
  path.join(fixture.name, kind, sourceName(fixture, kind).write);

const tomlRule = (id: string) => `"akan/${id}" = "${rules[id]?.meta.docs.recommended ?? "error"}"`;

//? Every built-in rule off, so the only thing left that can report is the plugin.
const lintConfig = (cases: FixtureCase[]) =>
  [
    "[lint]",
    `plugins = [${JSON.stringify(pluginPath)}]`,
    `categories = { correctness = "off", suspicious = "off", pedantic = "off", style = "off", nursery = "off", perf = "off", restriction = "off" }`,
    "",
    "[lint.rules]",
    ...[
      "bun:test/no-disabled-tests",
      "bun:test/valid-describe-callback",
      "bun:test/valid-expect",
      "bun:test/valid-expect-in-promise",
      "eslint/no-octal",
      "react/jsx-uses-react",
    ].map((id) => `"${id}" = "off"`),
    ...cases
      .filter((fixture) => ruleIdsOf(fixture).some((id) => rules[id]))
      .flatMap((fixture) => [
        "",
        "[[lint.overrides]]",
        `files = [${JSON.stringify(`${fixture.name}/**`)}]`,
        `rules = { ${ruleIdsOf(fixture)
          .filter((id) => rules[id])
          .map(tomlRule)
          .join(", ")} }`,
      ]),
    "",
  ].join("\n");

const fixtures = await collectCases();
//? macOS reports a temp file under /private, the path its /var symlink resolves to.
const workspace = await realpath(await mkdtemp(path.join(os.tmpdir(), "akan-lint-rules-")));

afterAll(async () => {
  await TestFolders.remove(workspace);
});

const lintFixtures = async () => {
  for (const fixture of fixtures)
    for (const kind of ["bad", "good"] as const) {
      const target = path.join(workspace, writtenPath(fixture, kind));
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, await readFixture(fixture, kind));
    }
  await writeFile(path.join(workspace, "bunfig.toml"), lintConfig(fixtures));
  const reportPath = path.join(workspace, "report.json");
  //? `--no-script`: a `lint` script in a package.json above the workspace would otherwise run instead of the linter.
  const proc = Bun.spawn([process.execPath, "lint", "--no-script", "-f", "json", "-o", reportPath, "."], {
    cwd: workspace,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (!existsSync(reportPath)) throw new Error(`bun lint wrote no report (exit ${exitCode}): ${stdout}${stderr}`);
  const results = JSON.parse(await readFile(reportPath, "utf-8")) as LintResult[];
  return { exitCode, results };
};

const { exitCode, results } = await lintFixtures();

const messagesOf = (fixture: FixtureCase, kind: FixtureKind) => {
  const target = path.join(workspace, writtenPath(fixture, kind));
  return results.filter((result) => path.relative(result.filePath, target) === "").flatMap((result) => result.messages);
};

const severityOfMarker = { "// @flag": "error", "// @warn": "warning" } as const;

const expectedReports = async (fixture: FixtureCase) =>
  (await readFixture(fixture, "bad")).split("\n").flatMap((line, index) =>
    Object.entries(severityOfMarker)
      .filter(([marker]) => line.includes(marker))
      .map(([, severity]) => `${index + 1}: ${severity}`),
  );

const byLine = (left: string, right: string) => Number.parseInt(left, 10) - Number.parseInt(right, 10);

describe("akan lint rules", () => {
  test("bun lint ran over every fixture and reported problems", () => {
    expect(fixtures.length).toBeGreaterThan(0);
    expect(exitCode).toBe(1);
  });

  test("every rule of the plugin has a fixture", () => {
    const covered = new Set(fixtures.flatMap(ruleIdsOf));
    expect(Object.keys(rules).filter((id) => !covered.has(id))).toEqual([]);
  });

  test("every fixture folder names rules the plugin has", () => {
    expect(fixtures.flatMap(ruleIdsOf).filter((id) => !rules[id])).toEqual([]);
  });

  test("no-deep-internal-import writes out the import a library's model has instead", () => {
    const fixture = fixtures.find(({ name }) => name === "no-deep-internal-import/library-model");
    expect(fixture && messagesOf(fixture, "bad").map(({ message }) => message)).toEqual([
      expect.stringContaining('`import { cnst as crew } from "@libs/crew"`, then `crew.Member`'),
      expect.stringContaining(
        'A model of shared comes from the library itself: `import { cnst as shared } from "@libs/shared"`, then `shared.File`, as in `field(shared.File)`.',
      ),
    ]);
  });

  test("no-clock-in-store-state names what was read and what to write instead", () => {
    const fixture = fixtures.find(({ name }) => name === "no-clock-in-store-state");
    const messages = fixture ? messagesOf(fixture, "bad").map(({ message }) => message) : [];
    expect(messages.map((message) => message.match(/`(.+?)` stands still/)?.[1])).toEqual([
      "dayjs()",
      "dayjs()",
      "new Date()",
      "Date()",
      "Date.now()",
      "performance.now()",
      "Math.random()",
      "crypto.randomUUID()",
      "crypto.getRandomValues(new Uint8Array(8))",
      "Date.now()",
      ...Array.from({ length: 5 }, () => "dayjs()"),
      "today",
      "weekAgo",
      "dayBefore",
      "draftKey",
    ]);
    expect(messages[0]).toContain(
      "Write null as the first value (from: null as Dayjs | null) and read the clock in an action, an effect or the component that shows it.",
    );
  });

  for (const fixture of fixtures) {
    test(`${fixture.name} reports each marked line in bad once, at its marker's severity`, async () => {
      const messages = messagesOf(fixture, "bad");
      expect(
        messages.map((message) => message.ruleId).filter((id) => !ruleIdsOf(fixture).includes(id?.slice(5) ?? "")),
      ).toEqual([]);
      if (fixture.meta.expect === "file") {
        expect(messages.length).toBeGreaterThan(0);
        return;
      }
      const expected = await expectedReports(fixture);
      expect(expected.length).toBeGreaterThan(0);
      const reported = messages.map((message) => `${message.line}: ${message.severity === 2 ? "error" : "warning"}`);
      expect(reported.sort(byLine)).toEqual(expected.sort(byLine));
    });

    test(`${fixture.name} leaves good clean`, async () => {
      const source = await readFixture(fixture, "good");
      expect(source.split("\n").filter((line) => line.includes("// @ok")).length).toBeGreaterThan(0);
      expect(messagesOf(fixture, "good").map((message) => `${message.line}: ${message.message}`)).toEqual([]);
    });
  }
});
