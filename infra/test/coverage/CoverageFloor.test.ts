import { describe, expect, test } from "bun:test";
import { ChangedLines } from "./ChangedLines";
import { CoverageFloor } from "./CoverageFloor";

const lines = (from: number, count: number) => Array.from({ length: count }, (_, idx) => from + idx);
const runsOf = (count: number, run: number) => new Map(lines(1, count).map((line) => [line, line <= run]));

describe("CoverageFloor", () => {
  const judge = (file: string, fresh: number, run: number, moved = 0) =>
    CoverageFloor.judge(file, { fresh: lines(1, fresh), moved: lines(fresh + 1, moved) }, runsOf(fresh + moved, run))
      .isUnder;

  test("is under when tests run less than half of twenty new lines or more", () => {
    expect(judge("pkgs/core/index.ts", 20, 9)).toBe(true);
    expect(judge("pkgs/core/index.ts", 20, 10)).toBe(false);
    expect(judge("pkgs/core/index.ts", 19, 0)).toBe(false);
  });

  test("lets a move pass with the lines it cannot do without, and holds a file written mostly anew", () => {
    expect(judge("pkgs/core/moved.ts", 30, 0, 90)).toBe(false);
    expect(judge("pkgs/core/moved.ts", 31, 0, 90)).toBe(true);
  });

  test("leaves what no machine of CI runs to who does", () => {
    expect(judge("pkgs/@akanjs/native/packages/cli/src/platforms/ios.ts", 200, 0)).toBe(false);
    expect(judge("pkgs/@akanjs/native/packages/cli/src/commands/doctor.ts", 200, 0)).toBe(true);
  });

  test("counts code alone: a comment and a type have no line in a report", () => {
    const runs = new Map(lines(101, 5).map((line) => [line, false]));
    expect(CoverageFloor.judge("pkgs/core/index.ts", { fresh: lines(1, 105), moved: [] }, runs)).toMatchObject({
      added: 5,
      missed: lines(101, 5),
      isUnder: false,
    });
  });
});

describe("ChangedLines", () => {
  test("tells a line that moved to another file, by its indent and its class apart, from a new one", () => {
    const diff = `diff --git a/pkgs/core/Host.ts b/pkgs/core/Host.ts
--- a/pkgs/core/Host.ts
+++ b/pkgs/core/Host.ts
@@ -10,4 +10 @@ export class Host {
-  async #close(reason: string) {
-    await this.#sockets.close(reason);
-    -- this.#count;
-  }
+  #sockets = new HostSockets();
diff --git a/pkgs/core/HostSockets.ts b/pkgs/core/HostSockets.ts
new file mode 100644
--- /dev/null
+++ b/pkgs/core/HostSockets.ts
@@ -0,0 +1,6 @@
+export class HostSockets {
+  static async close(reason: string) {
+      await Host.sockets.close(reason);
+      -- this.count;
+  }
+}
\\ No newline at end of file
`;
    expect(Object.fromEntries(ChangedLines.in(diff))).toEqual({
      "pkgs/core/Host.ts": { fresh: [10], moved: [] },
      "pkgs/core/HostSockets.ts": { fresh: [1, 6], moved: [2, 3, 4, 5] },
    });
  });

  test("a line copied twice is new the second time", () => {
    const diff = "+++ b/pkgs/core/a.ts\n@@ -1 +0,0 @@\n-run(one);\n@@ -5,0 +5,2 @@\n+run(one);\n+run(one);\n";
    expect(ChangedLines.in(diff).get("pkgs/core/a.ts")).toEqual({ fresh: [6], moved: [5] });
  });
});
