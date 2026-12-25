import { describe, expect, test } from "bun:test";
import path from "node:path";
import { writeText } from "../test/testHelpers";
import {
  devkitFile,
  evaluate,
  kitModuleNamed,
  option,
  shopFilesOf,
  stockFiles,
  writeWorkspace,
} from "./clientRuntime.fixture";

const noticeStore = `import { store } from "akanjs/store";

export class NoticeStore extends store("notice" as const, () => ({ noticeCount: 0, noticeText: "" })) {
  applyNotice(patch: { noticeCount?: number; noticeText?: string }) {
    this.set({ ...patch });
  }
}
`;
const orgStoreOf = (lib: string) => `import { kitLabel } from "@libs/${lib}/common";
import { store } from "akanjs/store";

import { st } from "../st";
import { fetch, sig } from "../useClient";

export class OrgStore extends store(sig.org, () => ({ orgCount: 0, orgLabel: kitLabel })) {
  async refreshOrgCount() {
    this.set({ orgCount: await fetch.orgCount() });
    st.do.applyNotice({ noticeText: "org" });
    st.do.callCrew();
  }
}
`;
const crewStore = `import { store } from "akanjs/store";

import { st } from "../st";

export class CrewStore extends store("crew" as const, () => ({ crewCalls: 0 })) {
  callCrew() {
    this.set({ crewCalls: st.get().orgCount });
  }
}
`;
const emptyServiceDictionary = `import { serviceDictionary } from "akanjs/dictionary";

export const dictionary = serviceDictionary(["en", "ko"]).translate({});
`;

//? Three scopes shaped like a workspace that failed: a lib store spreading into \`this.set\` that another lib's store
//? uses, two stores naming each other, and a store reached by fewer entries than its model's fetch piece.
const writeHarborWorkspace = (
  app: string,
  base: string,
  upper: string,
  moreAppFiles: Record<string, string> = {},
  moreUpperFiles: Record<string, string> = {},
) =>
  writeWorkspace({
    app,
    lib: base,
    libFiles: {
      ...stockFiles,
      "lib/_notice/notice.dictionary.ts": emptyServiceDictionary,
      "lib/_notice/notice.store.ts": noticeStore,
    },
    moreLibs: {
      [upper]: {
        "lib/option.ts": option,
        ...kitModuleNamed("org", "Org"),
        "lib/org/org.store.ts": orgStoreOf(base),
        "lib/_crew/crew.dictionary.ts": emptyServiceDictionary,
        "lib/_crew/crew.store.ts": crewStore,
        ...moreUpperFiles,
      },
    },
    appFiles: {
      ...shopFilesOf(base),
      "ui/Count.tsx": `import { st } from "@apps/${app}/client";\nexport const Count = () => st.use.itemCount();\n`,
      "ui/Note.tsx": `import { fetch } from "@apps/${app}/client";\nexport const Note = () => fetch.itemNote();\n`,
      "ui/Org.tsx": `import { st } from "@libs/${upper}/client";\nexport const Org = () => st.use.orgCount();\n`,
      "ui/Both.tsx": `import { st } from "@apps/${app}/client";\nexport const Both = () => [st.use.itemCount(), st.use.orgCount()];\n`,
      ...moreAppFiles,
    },
  });

interface RouteBuilt {
  failure: string | null;
  warnings: string[];
  wholeRuntimeEntries: string[];
  chunksLeftFromEarlierBundles: string[];
  storeChunks: string[];
  fetchPieceChunks: string[];
  storePiecesStoresImport: string[];
  storesBesideOrg: string[];
  storeFilesByEntry: Record<string, string[]>;
  constantsByEntry: Record<string, string[]>;
}

const routeBuildScript = (
  root: string,
  appName: string,
  entries: string[],
  store: string,
  fetchPiece: string,
  routes?: Record<string, string[]>,
) => `
const path = await import("node:path");
const { AppExecutor } = await import(${devkitFile("executors/appExecutor.ts")});
const { WorkspaceExecutor } = await import(${devkitFile("executors/workspaceExecutor.ts")});
const { ClientEntriesBundler } = await import(${devkitFile("frontendBuild/clientEntriesBundler.ts")});
const { RouteClientBuilder } = await import(${devkitFile("frontendBuild/routeClientBuilder.ts")});
const [root, appName, entries, store, fetchPiece, routes] = ${JSON.stringify([root, appName, entries, store, fetchPiece, routes ?? null])};
const app = AppExecutor.from(new WorkspaceExecutor({ workspaceRoot: root, repoName: "repo" }), appName);
const graphs = [];
const bundle = ClientEntriesBundler.prototype.bundle;
ClientEntriesBundler.prototype.bundle = async function () {
  const result = await bundle.call(this);
  graphs.push(result.graph);
  return result;
};
let failure = null;
const warnings = [];
app.logger.warn = (message) => {
  warnings.push(message);
};
await new RouteClientBuilder({
  app,
  seeds: [],
  entries: entries.map((entry) => path.join(root, entry)),
  artifact: {},
  browser: "chunks",
  ...(routes
    ? { entriesByRoute: new Map(Object.entries(routes).map(([route, held]) => [route, held.map((entry) => path.join(root, entry))])) }
    : {}),
})
  .build()
  .catch((error) => {
    failure = error.message;
  });
const measuredAgainst = (graph) => [...graph.chunksByModule.values()].flat().some((chunk) => chunk.split(path.sep).includes("client-whole"));
const browser = graphs.filter((graph) => !measuredAgainst(graph)).at(-1);
const earlierChunks = graphs.filter((graph) => graph !== browser).flatMap((graph) => [...graph.importsByChunk.keys()]);
const chunksLeft = [];
for (const chunk of new Set(earlierChunks))
  if (!chunk.split(path.sep).includes("client-ssr") && !browser.importsByChunk.has(chunk) && (await Bun.file(chunk).exists()))
    chunksLeft.push(path.basename(chunk));
const nameOf = (file) => path.relative(root, file).split(path.sep).join("/");
const chunksOf = (file) => (browser.chunksByModule.get(path.join(root, file)) ?? []).map((chunk) => path.basename(chunk));
const importsOf = (file) => (browser.importsByModule.get(file) ?? []).map((imported) => nameOf(imported.path));
const storeFiles = [...browser.importsByModule.keys()].filter((file) => file.endsWith(".store.ts"));
const reachedBy = (entry) => {
  const reached = new Set([...browser.importsByModule.keys()].filter((file) => importsOf(file).includes(entry)));
  for (const file of reached)
    for (const imported of browser.importsByModule.get(file) ?? []) if (!imported.lazy) reached.add(imported.path);
  return [...reached].map(nameOf);
};
const storeFilesOf = (entry) => reachedBy(entry).filter((file) => file.endsWith(".store.ts")).sort();
const constantsOf = (entry) => reachedBy(entry).filter((file) => file.endsWith("/lib/cnst.ts")).sort();
console.log(JSON.stringify({
  failure,
  warnings,
  wholeRuntimeEntries: entries.filter((entry) => reachedBy(entry).some((file) => /\\/lib\\/(st|useClient)\\.ts$/.test(file))),
  chunksLeftFromEarlierBundles: chunksLeft,
  storeChunks: chunksOf(store),
  fetchPieceChunks: chunksOf(fetchPiece),
  storePiecesStoresImport: storeFiles.flatMap(importsOf).filter((file) => /__client\\/[^_/][^/]*\\.st\\.ts$/.test(file)),
  storesBesideOrg: [...browser.importsByModule.keys()].map(nameOf).filter((file) => /__client\\/[^_/][^/]*\\.st\\.ts$/.test(file)).sort(),
  storeFilesByEntry: Object.fromEntries(entries.map((entry) => [entry, storeFilesOf(entry)])),
  constantsByEntry: Object.fromEntries(entries.map((entry) => [entry, constantsOf(entry)])),
}));
`;

describe("a build of a three-scope workspace", () => {
  test("passes its own check with a store and its model's fetch piece in different chunks, a file two entries share apart from the store piece it names, a lib store spreading into `this.set` and two stores naming each other, no store file importing a store piece", async () => {
    const [app, base, upper] = ["harbor", "berth", "jetty"];
    const temp = await writeHarborWorkspace(app, base, upper, {
      "ui/Tally.tsx": `import { st } from "@apps/${app}/client";\nexport const tally = () => st.use.itemCount();\n`,
      "ui/Wide.tsx": `import { tally } from "./Tally";\nexport const Wide = () => tally;\n`,
      "ui/Org.tsx": `import { st } from "@libs/${upper}/client";\nimport { tally } from "./Tally";\nexport const Org = () => [st.use.orgCount(), tally];\n`,
    });
    const entries = ["Count", "Note", "Org", "Both", "Wide"].map((name) => `apps/${app}/ui/${name}.tsx`);
    const built = (await evaluate(
      temp.root,
      routeBuildScript(
        temp.root,
        app,
        entries,
        `apps/${app}/lib/item/item.store.ts`,
        `apps/${app}/lib/__client/item.fetch.ts`,
      ),
      app,
    )) as unknown as RouteBuilt;
    expect(built.failure).toBeNull();
    expect(built.warnings).toEqual([]);
    expect(built.wholeRuntimeEntries).toEqual([]);
    expect(built.storeChunks).toHaveLength(1);
    expect(built.fetchPieceChunks).toHaveLength(1);
    expect(built.storeChunks).not.toEqual(built.fetchPieceChunks);
    expect(built.storePiecesStoresImport).toEqual([]);
    expect(built.storesBesideOrg).toEqual([
      `apps/${app}/lib/__client/item.st.ts`,
      `libs/${base}/lib/__client/item.st.ts`,
      `libs/${base}/lib/__client/notice.st.ts`,
      `libs/${upper}/lib/__client/crew.st.ts`,
      `libs/${upper}/lib/__client/org.st.ts`,
    ]);
  }, 240_000);

  test("warns once, naming both files, where a file imports a runtime piece only for its effect and the build splits the two apart, then builds every page on the whole runtime and leaves no chunk of the refused build", async () => {
    const [app, base, upper] = ["pier", "shed", "dock"];
    const temp = await writeHarborWorkspace(app, base, upper, {
      "ui/Count.tsx": `import { st } from "@apps/${app}/client";\nimport { hand } from "../../../shared/hand";\nexport const Count = () => [st.use.itemCount(), hand];\n`,
      "ui/Org.tsx": `import { st } from "@libs/${upper}/client";\nimport { hand } from "../../../shared/hand";\nexport const Org = () => [st.use.orgCount(), hand];\n`,
    });
    await writeText(
      path.join(temp.root, "shared/hand.ts"),
      `import "@apps/${app}/lib/__client/item.fetch";\nexport const hand = "hand";\n`,
    );
    const entries = ["Count", "Note", "Org", "Both"].map((name) => `apps/${app}/ui/${name}.tsx`);
    const built = (await evaluate(
      temp.root,
      routeBuildScript(temp.root, app, entries, "shared/hand.ts", `apps/${app}/lib/__client/item.fetch.ts`),
      app,
    )) as unknown as RouteBuilt;
    expect(built.failure).toBeNull();
    expect(built.warnings).toHaveLength(1);
    expect(built.warnings[0]?.split("\n")).toEqual([
      "[client-runtime] loading per module, this build would not load its modules in order:",
      expect.stringMatching(
        new RegExp(
          `^  - shared/hand\\.ts needs apps/${app}/lib/__client/item\\.fetch\\.ts loaded first, but its chunk \\S+\\.js does not import the chunk holding that piece$`,
        ),
      ),
      "Every page of this build loads the whole client runtime instead, not only what it uses. This is a bug in akan: report it with the lines above.",
    ]);
    expect(built.wholeRuntimeEntries).toEqual(entries);
    expect(built.chunksLeftFromEarlierBundles).toEqual([]);
    expect(await Bun.file(path.join(temp.root, `apps/${app}/.akan/cache/route-runtime.json`)).exists()).toBe(false);
  }, 240_000);

  test("passes its own check where an entry no route holds names a model whose constant file reads another lib's constants from that lib's barrel, and loads every constant there and none of that lib's in a route's page", async () => {
    const [app, base, upper] = ["ferry", "winch", "barge"];
    const orgConstant = kitModuleNamed("org", "Org")["lib/org/org.constant.ts"] ?? "";
    //* Enough for a page to pay for the files a split adds: under that, every page keeps the whole runtime.
    const ledger = Array.from({ length: 400 }, (_, index) => Bun.hash(`${index}`).toString(36)).join("");
    const temp = await writeHarborWorkspace(
      app,
      base,
      upper,
      {},
      {
        "lib/org/org.constant.ts": `import { cnst as ${base} } from "@libs/${base}";\n${orgConstant}\nexport const orgKinds = [${base}.Item.name, "${ledger}"];\n`,
        "lib/org/org.store.ts": orgStoreOf(base)
          .replace('import { st } from "../st";', 'import * as cnst from "../cnst";\nimport { st } from "../st";')
          .replace("orgLabel: kitLabel", "orgLabel: kitLabel + cnst.Org.name"),
      },
    );
    const [count, note, org] = ["Count", "Note", "Org"].map((name) => `apps/${app}/ui/${name}.tsx`);
    const built = (await evaluate(
      temp.root,
      routeBuildScript(
        temp.root,
        app,
        [count, note, org],
        `libs/${upper}/lib/org/org.store.ts`,
        `apps/${app}/lib/__client/item.fetch.ts`,
        { "/count": [count], "/note": [note] },
      ),
      app,
    )) as unknown as RouteBuilt;
    expect(built.failure).toBeNull();
    expect(built.constantsByEntry).toEqual({
      [count]: [],
      [note]: [],
      [org]: [`apps/${app}/lib/cnst.ts`, `libs/${upper}/lib/cnst.ts`, `libs/${base}/lib/cnst.ts`],
    });
  }, 240_000);

  test("loads every store in a page reaching, through a file outside `apps/` and `libs/` or one holding a macro import, a file a store imports whose code names another model's store, and only that store where a store imports the outside file too", async () => {
    const [app, base, upper] = ["marina", "buoy", "keel"];
    const temp = await writeHarborWorkspace(app, base, upper, {
      "lib/_bell/bell.dictionary.ts": emptyServiceDictionary,
      "lib/_bell/bell.store.ts": `import { store } from "akanjs/store";\n\nimport { latch } from "../../../../shared/latch";\n\nexport class BellStore extends store("bell" as const, () => ({ bellCount: 0 })) {\n  strike() {\n    latch();\n    this.set({ bellCount: 1 });\n  }\n}\n`,
      "ui/chime.ts": `import { st } from "../lib/st";\nexport const chime = () => st.do.applyNotice({ noticeText: "ring" });\n`,
      "ui/seal.ts": `export const seal = () => "stamp";\n`,
      "ui/host.ts": `import { seal } from "./seal" with { type: "macro" };\nimport { chime } from "./chime";\nexport const host = [seal(), chime];\n`,
      "ui/Stamp.tsx": `import { host } from "./host";\nexport const Stamp = () => host;\n`,
      "ui/Gate.tsx": `import { gate } from "../../../shared/gate";\nexport const Gate = () => gate;\n`,
      "ui/Ring.tsx": `import { chime } from "./chime";\nexport const Ring = () => chime;\n`,
      "ui/Latch.tsx": `import { latch } from "../../../shared/latch";\nexport const Latch = () => latch;\n`,
      "ui/Bell.tsx": `import { st } from "../lib/st";\nexport const Bell = () => st.use.bellCount();\n`,
    });
    await writeText(
      path.join(temp.root, "shared/gate.ts"),
      `import { chime } from "../apps/${app}/ui/chime";\nexport const gate = chime;\n`,
    );
    await writeText(
      path.join(temp.root, "shared/latch.ts"),
      `import { chime } from "../apps/${app}/ui/chime";\nexport const latch = chime;\n`,
    );
    const entries = ["Note", "Ring", "Stamp", "Gate", "Latch", "Bell"].map((name) => `apps/${app}/ui/${name}.tsx`);
    const [note, ring, stamp, gate, latch, bell] = entries;
    const built = (await evaluate(
      temp.root,
      routeBuildScript(temp.root, app, entries, `apps/${app}/ui/chime.ts`, `apps/${app}/lib/__client/item.fetch.ts`),
      app,
    )) as unknown as RouteBuilt;
    const noticeStoreFile = `libs/${base}/lib/_notice/notice.store.ts`;
    const unnamedStoreFile = `libs/${upper}/lib/_crew/crew.store.ts`;
    expect(built.failure).toBeNull();
    expect(built.storeFilesByEntry).toEqual({
      [note]: [],
      [ring]: [noticeStoreFile],
      [stamp]: expect.arrayContaining([noticeStoreFile, unnamedStoreFile]),
      [gate]: expect.arrayContaining([noticeStoreFile, unnamedStoreFile]),
      [latch]: [noticeStoreFile],
      [bell]: [`apps/${app}/lib/_bell/bell.store.ts`, noticeStoreFile],
    });
  }, 240_000);
});

const syncScript = (root: string, appName: string, method: "scan" | "scanSync" = "scan") => `
const { AppExecutor } = await import(${devkitFile("executors/appExecutor.ts")});
const { WorkspaceExecutor } = await import(${devkitFile("executors/workspaceExecutor.ts")});
const [root, appName] = ${JSON.stringify([root, appName])};
await AppExecutor.from(new WorkspaceExecutor({ workspaceRoot: root, repoName: "repo" }), appName).${method}();
console.log("{}");
`;
const scopeFilesOf = async (root: string) => {
  const files = [...new Bun.Glob("{apps,libs}/**/*").scanSync({ cwd: root, dot: true })]
    .map((file) => file.split(path.sep).join("/"))
    .filter((file) => !file.split("/").some((part) => part === "node_modules" || part === ".akan"));
  return Object.fromEntries(
    await Promise.all(files.map(async (file) => [file, await Bun.file(path.join(root, file)).text()] as const)),
  );
};

describe("the first sync of a new checkout", () => {
  test("writes what a second sync writes where a scope reaches a lib only through another lib, and gives each fetch piece its module's own constants", async () => {
    const [app, base, upper, top] = ["quay", "hull", "mast", "sail"];
    const orgFiles = kitModuleNamed("org", "Org");
    const temp = await writeWorkspace({
      app,
      lib: base,
      libFiles: stockFiles,
      moreLibs: {
        [upper]: {
          "lib/option.ts": option,
          ...orgFiles,
          "lib/org/org.constant.ts": `import { cnst as ${base} } from "@libs/${base}";\n${orgFiles["lib/org/org.constant.ts"] ?? ""}\nexport const orgKinds = [${base}.Item.name];\n`,
          "lib/org/org.signal.ts": (orgFiles["lib/org/org.signal.ts"] ?? "")
            .replace(
              'import * as srv from "../srv";',
              'import * as cnst from "../cnst";\nimport * as srv from "../srv";',
            )
            .replace(
              "orgCount: query(",
              `orgItem: query(cnst.${base}.LightItem, { guards: [Public], mcp: false }).exec(() => null),\n  orgCount: query(`,
            ),
        },
        [top]: {
          "lib/option.ts": option,
          ...kitModuleNamed("crate", "Crate"),
          "ui/Orgs.tsx": `import { st } from "@libs/${upper}/client";\nexport const Orgs = () => st.use.orgCount();\n`,
        },
      },
      appFiles: {
        ...shopFilesOf(base),
        "ui/Crates.tsx": `import { st } from "@libs/${top}/client";\nexport const Crates = () => st.use.crateCount();\n`,
      },
      scanned: false,
    });
    const libDepsOf = (files: Record<string, string>) =>
      (JSON.parse(files[`apps/${app}/akan.app.json`] ?? "{}") as { libDeps: string[] }).libDeps;
    //? Each in a process of its own: the scan orders libs among every lib the process has scanned, other tests' too.
    await evaluate(temp.root, syncScript(temp.root, app), app);
    const first = await scopeFilesOf(temp.root);
    await evaluate(temp.root, syncScript(temp.root, app), app);
    const second = await scopeFilesOf(temp.root);
    expect(libDepsOf(first)).toEqual([base, upper, top]);
    expect(first).toEqual(second);
    expect(first[`libs/${top}/lib/cnst.ts`]).toContain(`"@libs/${base}"`);
    const wholeConstants = Object.keys(first).filter(
      (file) => file.endsWith(".fetch.ts") && first[file]?.includes('from "../cnst"'),
    );
    expect(wholeConstants).toEqual([]);
  }, 240_000);

  test("records the routes of the lib pages it links, and lists a lib after the libs it depends on", async () => {
    const [app, base, upper] = ["pier", "zinc", "amber"];
    const temp = await writeWorkspace({
      app,
      lib: base,
      libFiles: stockFiles,
      moreLibs: {
        [upper]: {
          "lib/option.ts": option,
          ...kitModuleNamed("org", "Org"),
          "ui/Items.tsx": `import { st } from "@libs/${base}/client";\nexport const Items = () => st.use.itemCount();\n`,
          "page/about/_index.tsx": 'import { page } from "akanjs/client";\nexport default page().render(() => null);\n',
        },
      },
      appFiles: {
        ...shopFilesOf(base),
        "akan.config.ts": "export default { syncPageLibs: true };\n",
        "ui/Orgs.tsx": `import { st } from "@libs/${upper}/client";\nexport const Orgs = () => st.use.orgCount();\n`,
      },
      scanned: false,
    });
    await evaluate(temp.root, syncScript(temp.root, app, "scanSync"), app);
    const manifest = JSON.parse(await Bun.file(path.join(temp.root, "apps", app, "akan.app.json")).text()) as {
      libDeps: string[];
      routes: string[];
    };
    expect(manifest.libDeps).toEqual([base, upper]);
    expect(manifest.routes).toContain(`./(libs)/(${upper})/about/_index.tsx`);
  }, 240_000);
});
