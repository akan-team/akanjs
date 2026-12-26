import { describe, expect, test } from "bun:test";
import path from "node:path";
import type { App } from "../command";
import { precompressArtifacts } from "../frontendBuild/precompressArtifacts";
import { tempDirs, writeText as write } from "../test/testHelpers";
import { RouteJsBudget, type RouteJsSize } from "./routeJsBudget";

const makeTempRoot = tempDirs("akan-route-js-");
const size = (routeId: string, brotliKB: number): RouteJsSize => ({
  routeId,
  files: 1,
  rawBytes: brotliKB * 3 * 1024,
  brotliBytes: brotliKB * 1024,
  opened: { files: 0, brotliBytes: 0 },
});

describe("RouteJsBudget", () => {
  test("measures a route by the brotli sidecar of each file it loads, and a file with none by its raw bytes", async () => {
    const artifactDir = await makeTempRoot();
    await write(path.join(artifactDir, "client/rsc.js"), "r".repeat(3000));
    await write(path.join(artifactDir, "client/rsc.js.br"), "b".repeat(900));
    await write(path.join(artifactDir, "client/chunks/tiny.js"), "t".repeat(200));
    await write(path.join(artifactDir, "client/memo.js"), "m".repeat(5000));
    await write(path.join(artifactDir, "client/memo.js.br"), "b".repeat(1200));

    const sizes = await RouteJsBudget.measure(artifactDir, {
      "/:lang": ["/_akan/client/rsc.js", "/_akan/client/chunks/tiny.js"],
      "/:lang/memo": ["/_akan/client/rsc.js", "/_akan/client/chunks/tiny.js", "/_akan/client/memo.js"],
    });

    expect(sizes).toEqual([
      { routeId: "/:lang/memo", files: 3, rawBytes: 8200, brotliBytes: 2300, opened: { files: 0, brotliBytes: 0 } },
      { routeId: "/:lang", files: 2, rawBytes: 3200, brotliBytes: 1100, opened: { files: 0, brotliBytes: 0 } },
    ]);
  });

  test("sizes a file without its sidecar as precompressArtifacts compresses it, for a build that skips that step", async () => {
    const distPath = await makeTempRoot();
    const artifactDir = path.join(distPath, ".akan/artifact");
    await write(path.join(artifactDir, "client/page.js"), `export const x = ${JSON.stringify("page ".repeat(900))};`);
    await write(path.join(artifactDir, "client/tiny.js"), "t".repeat(200));
    const modulesByRoute = { "/:lang": ["/_akan/client/page.js", "/_akan/client/tiny.js"] };

    const inMemory = await RouteJsBudget.measure(artifactDir, modulesByRoute, { precompressed: false });
    await precompressArtifacts({ dist: { cwdPath: distPath }, verbose: () => undefined } as unknown as App);

    expect(inMemory).toEqual(await RouteJsBudget.measure(artifactDir, modulesByRoute));
    expect(inMemory[0]?.brotliBytes).toBeLessThan(inMemory[0]?.rawBytes ?? 0);
  });

  test("fails only a route past its entry plus the larger of 1% and 4KB, and leaves a route without one to the report", () => {
    const budget = RouteJsBudget.parse(
      JSON.stringify({ routeJsBrotliKB: { "/:lang": 100, "/:lang/memo": 120, "/:lang/feed": 500 } }),
    );
    const sizes = [
      { ...size("/:lang", 100), brotliBytes: 100 * 1024 + 4096 },
      { ...size("/:lang/memo", 120), brotliBytes: 120 * 1024 + 4097 },
      { ...size("/:lang/feed", 500), brotliBytes: 500 * 1024 + 5000 },
      size("/x", 900),
    ];

    expect(RouteJsBudget.limitOf(500)).toBe(500 * 1024 + 5120);
    expect(budget.overages(sizes)).toEqual([
      {
        routeId: "/:lang/memo",
        of: "loads",
        brotliBytes: 120 * 1024 + 4097,
        budgetKB: 120,
        limitBytes: 120 * 1024 + 4096,
      },
    ]);
    expect(budget.unbudgeted(sizes)).toEqual(["/x"]);
  });

  test("an update adds a new route, lowers an entry the route fits under, never raises one, and drops a gone route", () => {
    const committed = RouteJsBudget.parse(
      JSON.stringify({ env: "main", routeJsBrotliKB: { "/:lang": 100, "/:lang/memo": 120, "/:lang/gone": 50 } }),
    );
    const updated = committed.tightenedBy(
      [
        { ...size("/:lang", 90), brotliBytes: 90 * 1024 - 300 },
        size("/:lang/memo", 130),
        size("/:lang/new", 70),
        size("/:lang/Zeta", 10),
      ],
      "local",
    );

    expect(Object.fromEntries(updated.kbByRoute)).toEqual({
      "/:lang": 90,
      "/:lang/memo": 120,
      "/:lang/new": 70,
      "/:lang/Zeta": 10,
    });
    expect(updated.stringify()).toBe(
      `{\n  "env": "local",\n  "routeJsBrotliKB": {\n    "/:lang": 90,\n    "/:lang/Zeta": 10,\n    "/:lang/memo": 120,\n    "/:lang/new": 70\n  },\n  "routeOpenedJsBrotliKB": {}\n}\n`,
    );
  });

  describe("what a route opens by itself", () => {
    const opening = (routeId: string, openedKB: number): RouteJsSize => ({
      ...size(routeId, 100),
      opened: { files: openedKB ? 1 : 0, brotliBytes: openedKB * 1024 },
    });
    const text = (opened?: object) =>
      JSON.stringify({
        routeJsBrotliKB: { "/:lang": 100, "/:lang/docs": 100 },
        ...(opened ? { routeOpenedJsBrotliKB: opened } : {}),
      });

    test("is measured apart from what it loads first", async () => {
      const artifactDir = await makeTempRoot();
      await write(path.join(artifactDir, "client/page.js"), "p".repeat(300));
      await write(path.join(artifactDir, "client/chat.js"), "c".repeat(200));
      const loads = { "/:lang": ["/_akan/client/page.js"] };
      const opens = { "/:lang": ["/_akan/client/chat.js"] };
      const sizeByUrl = await RouteJsBudget.fileSizes(artifactDir, {
        all: [...loads["/:lang"], ...opens["/:lang"]],
      });

      expect(RouteJsBudget.sizesOf(loads, sizeByUrl, opens)).toEqual([
        { routeId: "/:lang", files: 1, rawBytes: 300, brotliBytes: 300, opened: { files: 1, brotliBytes: 200 } },
      ]);
    });

    test("fails past its own entry, and past nothing for a route the section leaves out", () => {
      const budget = RouteJsBudget.parse(text({ "/:lang/docs": 27 }));
      expect(budget.overages([opening("/:lang", 4), opening("/:lang/docs", 31)])).toEqual([]);
      expect(budget.overages([opening("/:lang", 5), opening("/:lang/docs", 32)])).toEqual([
        { routeId: "/:lang", of: "opens", brotliBytes: 5 * 1024, budgetKB: 0, limitBytes: 4096 },
        { routeId: "/:lang/docs", of: "opens", brotliBytes: 32 * 1024, budgetKB: 27, limitBytes: 31 * 1024 },
      ]);
    });

    test("is not checked against a file recorded before the section, and an update adds it", async () => {
      const before = RouteJsBudget.parse(text());
      expect(before.overages([opening("/:lang/docs", 500)])).toEqual([]);
      expect(before.stringify()).not.toContain(RouteJsBudget.openedSection);

      const updated = before.tightenedBy([opening("/:lang", 0), opening("/:lang/docs", 27)]);
      expect(Object.fromEntries(updated.openedKbByRoute ?? [])).toEqual({ "/:lang/docs": 27 });
      expect(updated.stringify()).toContain('"routeOpenedJsBrotliKB": {\n    "/:lang/docs": 27\n  }');
    });

    test("is never raised by an update, which still adds what a new route opens", () => {
      const updated = RouteJsBudget.parse(text({ "/:lang/docs": 27 })).tightenedBy([
        opening("/:lang", 9),
        opening("/:lang/docs", 40),
        opening("/:lang/new", 12),
      ]);
      expect(Object.fromEntries(updated.openedKbByRoute ?? [])).toEqual({ "/:lang/docs": 27, "/:lang/new": 12 });
    });

    test("refuses a section that is not a map of route ids to whole KB", () => {
      expect(() => RouteJsBudget.parse(text([]))).toThrow('"routeOpenedJsBrotliKB" maps each route id');
    });
  });

  test("names the environment a budget was recorded for when the build is for another", () => {
    const budget = RouteJsBudget.parse(JSON.stringify({ env: "main", routeJsBrotliKB: { "/:lang": 100 } }));

    expect(budget.envNote("main")).toBe("");
    expect(budget.envNote("local")).toBe(" (recorded for main, built for local)");
    expect(RouteJsBudget.parse(JSON.stringify({ routeJsBrotliKB: {} })).envNote("local")).toBe("");
  });

  test("refuses a file that is not a map of route ids to whole KB", () => {
    expect(() => RouteJsBudget.parse("{", "apps/shop/akan.budget.json")).toThrow(
      "apps/shop/akan.budget.json is not valid JSON.",
    );
    for (const text of ["{}", '{"routeJsBrotliKB":[]}', '{"routeJsBrotliKB":{"/":1.5}}', '{"routeJsBrotliKB":{"/":0}}'])
      expect(() => RouteJsBudget.parse(text)).toThrow('"routeJsBrotliKB" maps each route id to a whole number of KB.');
    expect(() => RouteJsBudget.parse('{"env":1,"routeJsBrotliKB":{}}')).toThrow('"env" names the environment');
  });

  describe("check", () => {
    const sizes = [{ ...size("/:lang/memo", 120), brotliBytes: 130 * 1024 }, size("/:lang/new", 70)];
    const setup = async (text?: string) => {
      const budgetPath = path.join(await makeTempRoot(), "akan.budget.json");
      if (text !== undefined) await write(budgetPath, text);
      return { app: "shop", budgetPath, source: "apps/shop/akan.budget.json", environment: "local" };
    };

    test("enforce fails a route over its limit, a route with no entry, a file it cannot read, and an app with no file", async () => {
      const over = await setup(JSON.stringify({ env: "main", routeJsBrotliKB: { "/:lang/memo": 120 } }));
      await expect(RouteJsBudget.check(sizes, { ...over, mode: "enforce" })).rejects.toThrow(
        "1 route over the JS budget in apps/shop/akan.budget.json (recorded for main, built for local):",
      );
      await expect(RouteJsBudget.check(sizes, { ...over, mode: "enforce" })).rejects.toThrow(
        "in apps/shop/akan.budget.json by hand.\n1 route with no entry in apps/shop/akan.budget.json",
      );
      const missing = await setup(JSON.stringify({ routeJsBrotliKB: { "/:lang/memo": 130 } }));
      await expect(RouteJsBudget.check(sizes, { ...missing, mode: "enforce" })).rejects.toThrow(
        [
          "1 route with no entry in apps/shop/akan.budget.json, which --check-budget checks every route against:",
          "  /:lang/new",
          "Record it in the same change: `akan build shop --update-budget` adds each new route at its measured size.",
        ].join("\n"),
      );
      const broken = await setup("{");
      await expect(RouteJsBudget.check(sizes, { ...broken, mode: "enforce" })).rejects.toThrow("is not valid JSON");
      await expect(RouteJsBudget.check(sizes, { ...(await setup()), mode: "enforce" })).rejects.toThrow(
        "--check-budget found no apps/shop/akan.budget.json: record one with `akan build shop --update-budget`.",
      );
    });

    test("report warns of an overage, a route with no entry and a file it cannot read, and fails none", async () => {
      const unbudgetedWarning = {
        file: "apps/shop/akan.budget.json",
        message: "/:lang/new has no entry; akan build --check-budget fails on it",
        fix: "record it with akan build shop --update-budget",
      };
      const over = await setup(
        JSON.stringify({ env: "main", routeJsBrotliKB: { "/:lang/memo": 120 }, routeOpenedJsBrotliKB: {} }),
      );
      expect(await RouteJsBudget.check(sizes, { ...over, mode: "report" })).toEqual({
        summary:
          "1 route(s) over apps/shop/akan.budget.json (recorded for main, built for local), reported only: /:lang/memo; 1 route(s) without an entry",
        warnings: [
          {
            file: "apps/shop/akan.budget.json",
            message:
              "/:lang/memo loads 133,120 bytes brotli, over its limit of 126,976 (recorded for main, built for local); akan build --check-budget fails on it",
            fix: "shrink what the route loads, or raise its entry with akan build shop --raise-budget",
          },
          unbudgetedWarning,
        ],
      });
      const broken = await setup("{");
      expect(await RouteJsBudget.check(sizes, { ...broken, mode: "report" })).toEqual({
        summary: "apps/shop/akan.budget.json is not valid JSON, not checked",
        warnings: [
          {
            file: "apps/shop/akan.budget.json",
            message: "apps/shop/akan.budget.json is not valid JSON; akan build --check-budget fails on it",
            fix: "correct it, or rewrite it with akan build shop --update-budget",
          },
        ],
      });
      expect(await RouteJsBudget.check(sizes, { ...(await setup()), mode: "report" })).toEqual({
        summary: "no akan.budget.json",
      });
      const within = await setup(JSON.stringify({ routeJsBrotliKB: { "/:lang/memo": 130 } }));
      expect(await RouteJsBudget.check(sizes, { ...within, mode: "report" })).toEqual({
        summary:
          'within apps/shop/akan.budget.json; 1 route(s) without an entry; no "routeOpenedJsBrotliKB", which --update-budget adds',
        warnings: [unbudgetedWarning],
      });
    });

    test("update writes the file for this build's environment, rewriting one it cannot read", async () => {
      const broken = await setup("{");
      expect(await RouteJsBudget.check(sizes, { ...broken, mode: "update" })).toEqual({
        summary: "apps/shop/akan.budget.json rewritten (apps/shop/akan.budget.json is not valid JSON)",
      });
      const written = RouteJsBudget.parse(await Bun.file(broken.budgetPath).text());
      expect(written.env).toBe("local");
      expect(Object.fromEntries(written.kbByRoute)).toEqual({ "/:lang/memo": 130, "/:lang/new": 70 });
    });

    test("update keeps an entry its route outgrew, and still fails the route", async () => {
      const over = await setup(JSON.stringify({ routeJsBrotliKB: { "/:lang/memo": 120 } }));
      await expect(RouteJsBudget.check(sizes, { ...over, mode: "update" })).rejects.toThrow("/:lang/memo");
      expect(RouteJsBudget.parse(await Bun.file(over.budgetPath).text()).kbByRoute.get("/:lang/memo")).toBe(120);
    });

    test("raise re-records every route at its measured size and names the entries it raised", async () => {
      const over = await setup(
        JSON.stringify({ env: "main", routeJsBrotliKB: { "/:lang/memo": 120, "/:lang/new": 90 } }),
      );
      expect(await RouteJsBudget.check(sizes, { ...over, mode: "raise" })).toEqual({
        summary: "apps/shop/akan.budget.json re-recorded at each route's measured size, raised: /:lang/memo",
      });
      const written = RouteJsBudget.parse(await Bun.file(over.budgetPath).text());
      expect(written.env).toBe("local");
      expect(Object.fromEntries(written.kbByRoute)).toEqual({ "/:lang/memo": 130, "/:lang/new": 70 });
      expect(await RouteJsBudget.check(sizes, { ...over, mode: "enforce" })).toEqual({
        summary: "within apps/shop/akan.budget.json",
      });
    });
  });

  test("names each route over budget, its limit, and how to resolve it", () => {
    expect(
      RouteJsBudget.formatOverages(
        [
          { routeId: "/:lang/memo", of: "loads", brotliBytes: 128_000, budgetKB: 120, limitBytes: 126_976 },
          { routeId: "/:lang/memo", of: "opens", brotliBytes: 9_000, budgetKB: 4, limitBytes: 8_192 },
        ],
        { app: "shop", source: "apps/shop/akan.budget.json" },
        " (recorded for main, built for local)",
      ),
    ).toBe(
      [
        "1 route over the JS budget in apps/shop/akan.budget.json (recorded for main, built for local):",
        "  /:lang/memo: 128,000 bytes brotli, over its limit of 126,976 (120KB + the larger of 1% and 4KB)",
        "  /:lang/memo: 9,000 bytes brotli opened by itself as it starts, over its limit of 8,192 (4KB + the larger of 1% and 4KB)",
        "Shrink what the route loads. If the growth is intended, record it in the same change: `akan build shop --raise-budget` re-records every route at its measured size, or raise the route's entry in apps/shop/akan.budget.json by hand.",
      ].join("\n"),
    );
  });
});
