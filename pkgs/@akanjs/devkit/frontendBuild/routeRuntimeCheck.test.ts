import { describe, expect, test } from "bun:test";
import type { ClientBundleGraph } from "./clientBuildTypes";
import { RouteRuntimeCheck } from "./routeRuntimeCheck";

const root = "/ws";
const abs = (file: string) => `${root}/${file}`;
const fetchPiece = "apps/demo/lib/__client/memo.fetch.ts";
const storePiece = "apps/demo/lib/__client/memo.st.ts";
const storeFile = "apps/demo/lib/memo/memo.store.ts";
const card = "apps/demo/ui/Card.tsx";

interface GraphShape {
  imports: Record<string, (string | { lazy: string })[]>;
  chunks?: Record<string, string[]>;
  chunkImports?: Record<string, string[]>;
}

const graphOf = ({ imports, chunks = {}, chunkImports = {} }: GraphShape): ClientBundleGraph => ({
  importsByModule: new Map(
    Object.entries(imports).map(([module, list]) => [
      abs(module),
      list.map((imported) =>
        typeof imported === "string" ? { path: abs(imported), lazy: false } : { path: abs(imported.lazy), lazy: true },
      ),
    ]),
  ),
  chunksByModule: new Map(Object.entries(chunks).map(([module, list]) => [abs(module), list])),
  importsByChunk: new Map(Object.entries(chunkImports)),
});

interface NarrowedShape {
  entries: Record<string, string>;
  wholeReaders?: string[];
  wholeConstantReaders?: string[];
}

const failuresOf = (shape: GraphShape, narrowed?: NarrowedShape) =>
  new RouteRuntimeCheck(
    root,
    graphOf(shape),
    narrowed
      ? {
          entries: new Map(Object.entries(narrowed.entries).map(([build, entry]) => [abs(build), abs(entry)])),
          wholeReaders: new Set((narrowed.wholeReaders ?? []).map(abs)),
          wholeConstantReaders: new Set((narrowed.wholeConstantReaders ?? []).map(abs)),
        }
      : null,
  ).failures;

describe("what a build loading per module checks in its own output", () => {
  const storeAndPiece = { [storeFile]: [fetchPiece], [fetchPiece]: [] };

  test("a module's chunk reaches the chunk of each runtime piece it imports, directly, through another chunk or by holding it", () => {
    const split = { [storeFile]: ["/out/store.js"], [fetchPiece]: ["/out/fetch.js"] };
    expect(failuresOf({ imports: storeAndPiece, chunks: split })).toEqual([
      "apps/demo/lib/memo/memo.store.ts needs apps/demo/lib/__client/memo.fetch.ts loaded first, but its chunk store.js does not import the chunk holding that piece",
    ]);
    const direct = { "/out/store.js": ["/out/fetch.js"] };
    const through = { "/out/store.js": ["/out/shared.js"], "/out/shared.js": ["/out/fetch.js"] };
    expect(failuresOf({ imports: storeAndPiece, chunks: split, chunkImports: direct })).toEqual([]);
    expect(failuresOf({ imports: storeAndPiece, chunks: split, chunkImports: through })).toEqual([]);
    const together = { [storeFile]: ["/out/store.js"], [fetchPiece]: ["/out/store.js"] };
    expect(failuresOf({ imports: storeAndPiece, chunks: together })).toEqual([]);
  });

  test("every chunk a module is copied into reaches the piece, and a piece asked for with `import()` needs no order", () => {
    const copied = { [storeFile]: ["/out/a.js", "/out/b.js"], [fetchPiece]: ["/out/fetch.js"] };
    const onlyFirst = { "/out/a.js": ["/out/fetch.js"] };
    expect(failuresOf({ imports: storeAndPiece, chunks: copied, chunkImports: onlyFirst })).toHaveLength(1);
    const lazy = { [card]: [{ lazy: storePiece }], [storePiece]: [] };
    const apart = { [card]: ["/out/card.js"], [storePiece]: ["/out/piece.js"] };
    expect(failuresOf({ imports: lazy, chunks: apart })).toEqual([]);
  });

  describe("a file bundled in parts", () => {
    interface PlacedPart {
      needs: string[];
      chunks: string[];
    }
    //? The bundler imports a part by its own name, so what holds the parts together is only the file they are of.
    const failuresOfParts = (parts: Record<string, PlacedPart>, chunkImports: Record<string, string[]>) => {
      const linked = Object.entries({ ...parts, [storePiece]: { needs: [], chunks: ["/out/piece.js"] } }).map(
        ([input, { needs, chunks }]) => ({ input, module: abs(input.split("?")[0] ?? ""), needs, chunks }),
      );
      const chunksOf = Map.groupBy(linked, ({ module }) => module);
      const graph: ClientBundleGraph = {
        ...graphOf({ imports: {}, chunkImports }),
        chunksByModule: new Map([...chunksOf].map(([module, held]) => [module, held.flatMap(({ chunks }) => chunks)])),
        linked,
      };
      return new RouteRuntimeCheck(root, graph).failures;
    };
    const part = (id: string) => `${card}?akan-part=${id}`;
    const missing = (chunk: string) =>
      `apps/demo/ui/Card.tsx needs apps/demo/lib/__client/memo.st.ts loaded first, but its chunk ${chunk} does not import the chunk holding that piece`;

    test("is checked part by part: only the chunk of the part importing a piece has to reach it", () => {
      const parts = {
        [part("p0")]: { needs: [storePiece], chunks: ["/out/naming.js"] },
        [part("p1")]: { needs: [], chunks: ["/out/plain.js"] },
      };

      expect(failuresOfParts(parts, { "/out/naming.js": ["/out/piece.js"] })).toEqual([]);
      expect(failuresOfParts(parts, { "/out/plain.js": ["/out/piece.js"] })).toEqual([missing("naming.js")]);
    });

    test("needs what the part it takes from imports: a piece the file loads is loaded before each of its exports", () => {
      const parts = {
        [part("p0")]: { needs: [part("rest")], chunks: ["/out/card.js"] },
        [part("rest")]: { needs: [storePiece], chunks: ["/out/rest.js"] },
      };

      expect(failuresOfParts(parts, { "/out/rest.js": ["/out/piece.js"] })).toEqual([missing("card.js")]);
      expect(failuresOfParts(parts, { "/out/card.js": ["/out/rest.js"], "/out/rest.js": ["/out/piece.js"] })).toEqual(
        [],
      );
      expect(failuresOfParts(parts, { "/out/card.js": ["/out/rest.js"] })).toEqual([missing("rest.js")]);
    });

    test("needs what a file left without code imports", () => {
      const barrel = "apps/demo/ui/index.ts";
      const parts = {
        [card]: { needs: [barrel], chunks: ["/out/card.js"] },
        [barrel]: { needs: [storePiece], chunks: [] },
      };

      expect(failuresOfParts(parts, {})).toEqual([missing("card.js")]);
      expect(failuresOfParts(parts, { "/out/card.js": ["/out/piece.js"] })).toEqual([]);
    });
  });

  test("no store file is imported back by a runtime piece that a file it imports loads", () => {
    const helper = "apps/demo/webkit/relabel.ts";
    const cycle = { [storeFile]: [helper], [helper]: [storePiece], [storePiece]: [storeFile] };
    expect(failuresOf({ imports: cycle })).toEqual([
      "apps/demo/lib/memo/memo.store.ts imports apps/demo/webkit/relabel.ts, which loads apps/demo/lib/__client/memo.st.ts, and that piece imports the store file back before it is defined: move what apps/demo/webkit/relabel.ts reads from the store out of the files a store file imports",
    ]);
    expect(failuresOf({ imports: { ...cycle, [helper]: [] } })).toEqual([]);
    const uiCycle = { [card]: ["apps/demo/ui/Frame.tsx"], "apps/demo/ui/Frame.tsx": [card, storePiece] };
    expect(failuresOf({ imports: { ...uiCycle, [storePiece]: [storeFile], [storeFile]: [] } })).toEqual([]);
  });

  test("a page built to load only the modules its code names reaches neither a file needing every module nor the runtime of every module", () => {
    const entry = "apps/demo/.akan/generated/client-entry-bootstrap-route/Card.tsx";
    const run = "apps/demo/ui/Run.tsx";
    const whole = "apps/demo/lib/st.ts";
    const entries = { [entry]: card };
    expect(
      failuresOf({ imports: { [entry]: [card], [card]: [run], [run]: [] } }, { entries, wholeReaders: [run] }),
    ).toEqual([
      "apps/demo/ui/Card.tsx was built to load only the modules its code names, but it reaches apps/demo/ui/Run.tsx, which needs every module",
    ]);
    expect(failuresOf({ imports: { [entry]: [card], [card]: [whole], [whole]: [] } }, { entries })).toEqual([
      "apps/demo/ui/Card.tsx was built to load only the modules its code names, but apps/demo/ui/Card.tsx imports apps/demo/lib/st.ts, the runtime of every module",
    ]);
    expect(
      failuresOf(
        { imports: { [entry]: [card], [card]: [{ lazy: run }], [run]: [] } },
        { entries, wholeReaders: [run] },
      ),
    ).toEqual([]);
    expect(failuresOf({ imports: { [entry]: [card], [card]: [] } }, { entries, wholeReaders: [run] })).toEqual([]);
  });

  test("a registration piece loads before the file reading its model, and no file it loads imports it back", () => {
    const registration = "apps/demo/lib/__client/memo.cnst.ts";
    const constant = "apps/demo/lib/memo/memo.constant.ts";
    const reads = { [card]: [registration], [registration]: [constant], [constant]: [] };
    const apart = { [card]: ["/out/card.js"], [registration]: ["/out/cnst.js"] };
    expect(failuresOf({ imports: reads, chunks: apart })).toEqual([
      "apps/demo/ui/Card.tsx needs apps/demo/lib/__client/memo.cnst.ts loaded first, but its chunk card.js does not import the chunk holding that piece",
    ]);
    expect(failuresOf({ imports: reads, chunks: apart, chunkImports: { "/out/card.js": ["/out/cnst.js"] } })).toEqual(
      [],
    );
    const helper = "apps/demo/common/label.ts";
    const back = { [registration]: [constant], [constant]: [helper], [helper]: [registration] };
    expect(failuresOf({ imports: back })).toEqual([
      "apps/demo/lib/__client/memo.cnst.ts loads files that import it back through apps/demo/common/label.ts, which reads the model before it is registered",
    ]);
    expect(failuresOf({ imports: { ...back, [helper]: [] } })).toEqual([]);
  });

  test("a registration piece answering from `lib/cnst.ts` needs that file loaded first, wherever its bare re-export lands", () => {
    const answering = "apps/demo/lib/__client/board.cnst.ts";
    const constants = "apps/demo/lib/cnst.ts";
    const imports = { [fetchPiece]: [answering], [answering]: [constants], [constants]: [] };
    const chunks = { [fetchPiece]: ["/out/fetch.js"], [answering]: ["/out/empty.js"], [constants]: ["/out/cnst.js"] };
    const toConstants = { "/out/fetch.js": ["/out/cnst.js"] };
    const answered = { entries: {}, wholeConstantReaders: [answering] };
    expect(failuresOf({ imports, chunks, chunkImports: toConstants }, answered)).toEqual([]);
    expect(failuresOf({ imports, chunks }, answered)).toEqual([
      "apps/demo/lib/__client/memo.fetch.ts needs apps/demo/lib/__client/board.cnst.ts loaded first, but its chunk fetch.js does not import the chunk holding that piece",
    ]);
    expect(failuresOf({ imports, chunks, chunkImports: toConstants }, { entries: {} })).toHaveLength(1);
    expect(failuresOf({ imports, chunks, chunkImports: toConstants })).toHaveLength(1);
    const together = { ...imports, [constants]: [answering] };
    expect(failuresOf({ imports: together }, answered)).toEqual([]);
    expect(failuresOf({ imports: together }, { entries: {} })).toHaveLength(1);
  });

  test("a page built to load only the modules its code names reaches every constant only through a file `akan quality runtime` names", () => {
    const entry = "apps/demo/.akan/generated/client-entry-bootstrap-route/Card.tsx";
    const entries = { [entry]: card };
    const registration = "apps/demo/lib/__client/board.cnst.ts";
    const constant = "apps/demo/lib/board/board.constant.ts";
    const barrel = "libs/kit/index.ts";
    const libConstants = "libs/kit/lib/cnst.ts";
    const throughBarrel = {
      [entry]: [card],
      [card]: [registration],
      [registration]: [constant],
      [constant]: [barrel],
      [barrel]: [libConstants],
      [libConstants]: [],
    };
    expect(failuresOf({ imports: throughBarrel }, { entries })).toEqual([
      "apps/demo/ui/Card.tsx was built to load only the modules its code names, but libs/kit/index.ts imports libs/kit/lib/cnst.ts, the constants of every model, for no reason `akan quality runtime` names",
    ]);
    expect(failuresOf({ imports: throughBarrel }, { entries, wholeConstantReaders: [constant] })).toEqual([]);
    const own = "apps/demo/lib/cnst.ts";
    const computed = { [entry]: [card], [card]: [own], [own]: [] };
    expect(failuresOf({ imports: computed }, { entries })).toHaveLength(1);
    expect(failuresOf({ imports: computed }, { entries, wholeConstantReaders: [card] })).toEqual([]);
    expect(failuresOf({ imports: { [entry]: [card], [card]: [{ lazy: own }], [own]: [] } }, { entries })).toEqual([]);
  });

  test("a page a registration piece answering from `lib/cnst.ts` already makes load every constant may reach them through a constant file left as written, and no further than that piece loads", () => {
    const entry = "apps/demo/.akan/generated/client-entry-bootstrap-route/board.ref.tsx";
    const reference = "apps/demo/lib/__client/board.ref.ts";
    const entries = { [entry]: reference };
    const boardStorePiece = "apps/demo/lib/__client/board.st.ts";
    const boardStore = "libs/kit/lib/board/board.store.ts";
    const answering = "libs/kit/lib/__client/board.cnst.ts";
    const constant = "libs/kit/lib/board/board.constant.ts";
    const [kitConstants, appConstants] = ["libs/kit/lib/cnst.ts", "apps/demo/lib/cnst.ts"];
    const [baseBarrel, baseConstants] = ["libs/base/index.ts", "libs/base/lib/cnst.ts"];
    const handedOverByNoRoute = {
      [entry]: [reference],
      [reference]: [boardStorePiece],
      [boardStorePiece]: [boardStore],
      [boardStore]: [answering, constant],
      [answering]: [kitConstants, appConstants],
      [kitConstants]: [constant],
      [constant]: [baseBarrel],
      [baseBarrel]: [baseConstants],
      [appConstants]: [kitConstants, baseBarrel],
      [baseConstants]: [],
    };
    expect(failuresOf({ imports: handedOverByNoRoute }, { entries, wholeConstantReaders: [answering] })).toEqual([]);
    expect(failuresOf({ imports: handedOverByNoRoute }, { entries })).toEqual([
      "apps/demo/lib/__client/board.ref.ts was built to load only the modules its code names, but libs/kit/lib/__client/board.cnst.ts imports libs/kit/lib/cnst.ts, the constants of every model, for no reason `akan quality runtime` names",
    ]);
    const ownScopeOnly = { ...handedOverByNoRoute, [answering]: [kitConstants], [kitConstants]: [] };
    expect(failuresOf({ imports: ownScopeOnly }, { entries, wholeConstantReaders: [answering] })).toEqual([
      "apps/demo/lib/__client/board.ref.ts was built to load only the modules its code names, but libs/base/index.ts imports libs/base/lib/cnst.ts, the constants of every model, for no reason `akan quality runtime` names",
    ]);
  });

  test("a failing check names the first failures, how many more there are, what the build does instead and that it is a bug to report", () => {
    const stores = Array.from(
      { length: RouteRuntimeCheck.shown + 2 },
      (_, index) => `apps/demo/lib/m${index}/m${index}.store.ts`,
    );
    const imports = { ...Object.fromEntries(stores.map((store) => [store, [fetchPiece]])), [fetchPiece]: [] };
    const chunks = {
      ...Object.fromEntries(stores.map((store) => [store, ["/out/store.js"]])),
      [fetchPiece]: ["/out/fetch.js"],
    };
    const check = new RouteRuntimeCheck(root, graphOf({ imports, chunks }));
    expect(check.refusal).toBe(
      [
        "[client-runtime] loading per module, this build would not load its modules in order:",
        ...stores
          .slice(0, RouteRuntimeCheck.shown)
          .map(
            (store) =>
              `  - ${store} needs ${fetchPiece} loaded first, but its chunk store.js does not import the chunk holding that piece`,
          ),
        "  - and 2 more",
        "Every page of this build loads the whole client runtime instead, not only what it uses. This is a bug in akan: report it with the lines above.",
      ].join("\n"),
    );
    expect(new RouteRuntimeCheck(root, graphOf({ imports: storeAndPiece })).refusal).toBeNull();
  });

  test("a route loading a scope's whole file and a piece of that scope is named, unless one of the two takes its part from the other", () => {
    const whole = "apps/demo/lib/useClient.ts";
    const constants = "apps/demo/lib/cnst.ts";
    const constantPiece = "apps/demo/lib/__client/memo.cnst.ts";
    const kitPiece = "libs/kit/lib/__client/memo.fetch.ts";
    const frame = "apps/demo/ui/Frame.tsx";
    const later = "apps/demo/ui/Later.tsx";
    const repeatedOf = (imports: GraphShape["imports"], routes: Record<string, string[]>) =>
      new RouteRuntimeCheck(root, graphOf({ imports }), {
        entries: new Map(),
        wholeReaders: new Set(),
        routes: new Map(Object.entries(routes).map(([route, entries]) => [route, entries.map(abs)])),
      }).repeated;
    const both = { [frame]: [whole], [card]: [fetchPiece], [whole]: [], [fetchPiece]: [] };
    expect(repeatedOf(both, { "/frame": [frame, card], "/plain": [frame], "/card": [card] })).toEqual([
      `${whole} and ${fetchPiece} both load on 1 route(s), the first /frame: the piece holds again what the file holds`,
    ]);
    expect(repeatedOf({ ...both, [whole]: [fetchPiece] }, { "/frame": [frame, card] })).toEqual([]);
    expect(repeatedOf({ ...both, [fetchPiece]: [whole] }, { "/frame": [frame, card] })).toEqual([]);
    expect(repeatedOf({ ...both, [card]: [kitPiece], [kitPiece]: [] }, { "/frame": [frame, card] })).toEqual([]);
    const asked = { [frame]: [whole, { lazy: later }], [later]: [fetchPiece], [whole]: [], [fetchPiece]: [] };
    expect(repeatedOf(asked, { "/frame": [frame] })).toHaveLength(1);
    const registered = { [frame]: [constants], [card]: [constantPiece], [constants]: [], [constantPiece]: [] };
    expect(repeatedOf(registered, { "/frame": [frame, card] })).toEqual([
      `${constants} and ${constantPiece} both load on 1 route(s), the first /frame: the piece holds again what the file holds`,
    ]);
  });
});
