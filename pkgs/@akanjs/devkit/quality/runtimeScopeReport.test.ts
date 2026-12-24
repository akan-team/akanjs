import { describe, expect, test } from "bun:test";
import { mkdir, symlink } from "node:fs/promises";
import path from "node:path";
import { tempDirs, writeText } from "../test/testHelpers";
import { RuntimeScopeReport } from "./runtimeScopeReport";

const makeTempRoot = tempDirs("akan-devkit-runtime-scope-report-");

describe("RuntimeScopeReport", () => {
  test("prints a note per file that loads its scope's whole runtime, then one line per scope", () => {
    const summary = {
      scope: "apps/demo",
      table: true,
      tableMs: 12.4,
      clientFiles: 40,
      readers: 6,
      resolvable: 5,
      wholeScope: 1,
      wholeConstants: 0,
      analysisMs: 3.2,
      slowestFile: { file: "apps/demo/ui/Card.tsx", ms: 1.26 },
      approximations: [],
    };
    const note = {
      file: "apps/demo/ui/Card.tsx",
      scope: "apps/demo",
      reason: "passed-on" as const,
      line: 4,
      column: 30,
      text: "fetch",
      message: "`fetch`: the names read from it where it goes are not visible here",
    };
    expect(
      RuntimeScopeReport.format({
        scopes: [summary, { ...summary, scope: "apps/bare", table: false }],
        notes: [note],
        markerPins: [],
      }).split("\n"),
    ).toEqual([
      "apps/demo/ui/Card.tsx:4:30 - note akan.runtime.whole-scope: `fetch`: the names read from it where it goes are not visible here. The file works; a page that loads it loads apps/demo's whole client runtime.",
      "",
      "apps/demo: 6 of 40 client files read the runtime, 5 per module, 1 whole (table 12ms, analysis 3ms, slowest file 1.3ms)",
      "apps/bare: no generated client runtime to read (run akan sync); table 12ms, analysis 3ms",
    ]);
  });

  test("names each file that keeps every constant, with the reason, and counts them per scope", () => {
    const summary = {
      scope: "apps/demo",
      table: true,
      tableMs: 1,
      clientFiles: 4,
      readers: 2,
      resolvable: 2,
      wholeScope: 0,
      wholeConstants: 1,
      analysisMs: 1,
      slowestFile: null,
      approximations: [],
    };
    const note = {
      file: "apps/demo/ui/Status.tsx",
      scope: "apps/demo",
      constants: true,
      reason: "computed-access" as const,
      line: 2,
      column: 40,
      text: "cnst[name]",
      message: "`cnst[name]`: the constant is picked at run time",
    };
    expect(RuntimeScopeReport.format({ scopes: [summary], notes: [note], markerPins: [] }).split("\n")).toEqual([
      "apps/demo/ui/Status.tsx:2:40 - note akan.runtime.whole-constants: `cnst[name]`: the constant is picked at run time. The file works; a page that loads it loads the constants of every model apps/demo reaches.",
      "",
      "apps/demo: 2 of 4 client files read the runtime, 2 per module, 0 whole, 1 keep every constant (table 1ms, analysis 1ms)",
    ]);
  });

  test("notes a file loading the whole runtime as such even when it names each constant it reads", () => {
    const verdict = {
      resolvable: false as const,
      problems: [],
      reason: "passed-on" as const,
      line: 9,
      column: 43,
      text: "fetch",
      message: "`fetch`: the names read from it where it goes are not visible here",
      constants: { reads: [], imports: [], problems: [] },
    };
    const note = RuntimeScopeReport.noteOf("apps/demo/ui/Ping.tsx", "apps/demo", verdict);
    expect(note).toEqual({
      file: "apps/demo/ui/Ping.tsx",
      scope: "apps/demo",
      reason: "passed-on",
      line: 9,
      column: 43,
      text: "fetch",
      message: "`fetch`: the names read from it where it goes are not visible here",
    });
    expect(RuntimeScopeReport.format({ scopes: [], notes: [note], markerPins: [] }).split("\n")[0]).toContain(
      "note akan.runtime.whole-scope:",
    );
  });

  test("notes every line of a file that keeps it whole, not the first alone, and counts the file once", async () => {
    const root = await makeTempRoot();
    await mkdir(path.join(root, "node_modules"));
    await symlink(path.resolve(import.meta.dir, "../../../akanjs"), path.join(root, "node_modules/akanjs"), "dir");
    await writeText(path.join(root, "apps/demo/akan.config.ts"), "export default {};\n");
    await writeText(path.join(root, "apps/demo/lib/st.ts"), "export const st = {};\n");
    await writeText(
      path.join(root, "apps/demo/ui/Pick.tsx"),
      [
        '"use client";',
        'import { cnst, fetch, st } from "@apps/demo/client";',
        "export const Pick = ({ name }: { name: string }) => {",
        "  const picked = st.use[name]();",
        "  hand(fetch);",
        "  return <>{cnst[name].title}{cnst[picked].title}</>;",
        "};",
      ].join("\n"),
    );

    const { scopes, notes } = await RuntimeScopeReport.scan(root);

    expect(notes.map(({ line, constants = false }) => [line, constants])).toEqual([
      [6, true],
      [6, true],
      [4, false],
      [5, false],
    ]);
    expect(scopes).toMatchObject([{ scope: "apps/demo", readers: 1, wholeScope: 1, wholeConstants: 1 }]);
  });
});
