import { afterAll, describe, expect, spyOn, test } from "bun:test";
import { mkdir, readdir, realpath, rm, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Logger } from "akanjs/common";
import { runtimeFamilies, type RuntimeFamily, RuntimeNameTable } from "../routeAnalysis/runtimeNameTable";
import { RuntimeUse } from "../routeAnalysis/runtimeUse";
import { createTempApp, writeJson, writeText } from "../test/testHelpers";
import { RouteRuntime } from "../transforms/routeRuntime";
import {
  akanjsRoot,
  bundleForBrowser,
  evaluate,
  kitModuleNamed,
  option,
  shopFilesOf,
  stockFiles,
  trackRoot,
  writeWorkspace,
} from "./clientRuntime.fixture";

const recordedPath = path.join(import.meta.dir, "clientRuntimeKeys.fixture.json");
const baseModules = ["agent", "base"];
const howToRecord =
  "The keys an app's whole client runtime answers no longer match clientRuntimeKeys.fixture.json. If the change is " +
  "intended, record them with AKAN_RECORD_CLIENT_RUNTIME_KEYS=1 bun test --isolate ./executors/clientRuntimeKeys.test.ts " +
  "and review the fixture's diff.";

const keysScript = `
import { FetchClient } from "akanjs/fetch";
const { fetch, sig } = await import("./apps/demo/lib/useClient.ts");
const { st } = await import("./apps/demo/lib/st.ts");
const sorted = (keys) => [...new Set(keys)].sort();
const serializedSignal = fetch.serializedSignal;
const handlers = Object.entries(serializedSignal).flatMap(([refName, signal]) =>
  FetchClient.claimsOf(refName, signal).handlers.map(({ key }) => key),
);
console.log(JSON.stringify({
  "st.do": sorted(Object.keys(st.do)),
  "st.use": sorted(Object.keys(st.use)),
  "st.slice": sorted(Object.keys(st.slice)),
  "fetch.slice": sorted(Object.keys(fetch.slice)),
  sig: sorted(Object.keys(sig)),
  "fetch.serializedSignal": sorted(Object.keys(serializedSignal)),
  "FetchClient.claimsOf": sorted(handlers),
}));
`;

const moduleKeysScript = `
import { FetchClient } from "akanjs/fetch";
import { StoreInstance, StoreRegistry } from "akanjs/store";
const { fetch, sig } = await import("./apps/demo/lib/useClient.ts");
await import("./apps/demo/lib/st.ts");
const modules = {};
const add = (refName, family, keys) => ((modules[refName] ??= {})[family] ??= []).push(...keys);
for (const [refName, store] of StoreRegistry.stores) {
  const own = new StoreInstance(StoreRegistry.merge("own", store));
  for (const family of ["do", "use", "slice"]) add(refName, "st." + family, Object.keys(own[family]));
}
for (const [refName, signal] of Object.entries(fetch.serializedSignal))
  add(refName, "fetch", FetchClient.claimsOf(refName, signal).handlers.map(({ key }) => key));
for (const [key, { refName }] of Object.entries(fetch.slice)) add(refName, "fetch.slice", [key]);
for (const refName of Object.keys(fetch.serializedSignal)) add(refName, "fetch.serializedSignal", [refName]);
for (const refName of Object.keys(sig)) add(refName, "sig", [refName]);
console.log(JSON.stringify(modules));
`;

const browserScript = `
Object.assign(globalThis, { window: globalThis, location: new URL("http://localhost:4200/") });
const { FetchClient } = await import("akanjs/fetch");
const app = await import("./apps/demo/lib/useClient.ts");
const lib = await import("./libs/kit/lib/useClient.ts");
const tab = FetchClient.build({}, {}).fetch;
console.log(JSON.stringify({
  appIsTab: app.fetch === tab,
  libIsTab: lib.fetch === tab,
  "fetch.slice": Object.keys(tab.slice).sort(),
}));
`;

const pageModuleFiles: Record<string, string> = {
  ...kitModuleNamed("page", "Page"),
  "lib/page/Page.Unit.tsx": "export const Card = () => null;\n",
};

const clientBarrelScript = `
const { Page, st, usePage } = await import("./apps/site/client.ts");
console.log(JSON.stringify({ unit: typeof Page.Unit.Card, store: typeof st.do.refreshPageCount, usePage: typeof usePage }));
`;

let demoRoot: Promise<string> | null = null;
const demoWorkspace = () => {
  demoRoot ??= writeWorkspace({ kept: true }).then(({ root }) => root);
  return demoRoot;
};
afterAll(async () => {
  if (demoRoot) await rm(await demoRoot, { recursive: true, force: true });
});

//? The scan caches each app and lib by name for the process, so a second `demo` or `kit` would reuse the first's.
const writePageWorkspace = async () => {
  const temp = trackRoot(await createTempApp("site", await realpath(os.tmpdir())));
  const { root } = temp;
  await mkdir(path.join(root, "node_modules"), { recursive: true });
  await symlink(akanjsRoot, path.join(root, "node_modules/akanjs"));
  await writeJson(path.join(root, "tsconfig.json"), {
    compilerOptions: { target: "ESNext", paths: { "@apps/*": ["./apps/*"] } },
    references: [],
  });
  await writeJson(path.join(root, "apps/site/tsconfig.json"), { extends: "../../tsconfig.json" });
  for (const [file, content] of Object.entries({ "lib/option.ts": option, ...pageModuleFiles }))
    await writeText(path.join(root, "apps/site", file), content);
  await temp.app.scan();
  return root;
};

describe("an app's whole client runtime", () => {
  test("answers the same store, fetch and signal keys as recorded, and in a browser shares the tab's one fetch client with its lib", async () => {
    const root = await demoWorkspace();
    const keys = await evaluate(root, keysScript);
    if (process.env.AKAN_RECORD_CLIENT_RUNTIME_KEYS === "1")
      await Bun.write(recordedPath, `${JSON.stringify(keys, null, 2)}\n`);
    expect(keys, howToRecord).toEqual(await Bun.file(recordedPath).json());
    expect(await evaluate(root, browserScript)).toEqual({
      appIsTab: true,
      libIsTab: true,
      "fetch.slice": ["item", "itemInPublic", "itemWithNote", "tag", "tagInPublic"],
    });
  }, 120_000);

  test("loads from the client barrel when a database module is named page, its UI and store included", async () => {
    const loaded = await evaluate(await writePageWorkspace(), clientBarrelScript, "site");
    expect(loaded).toEqual({ unit: "function", store: "function", usePage: "function" });
  }, 120_000);
});

describe("the client runtime name table", () => {
  test("reads from source every name the whole runtime answers, each owned by the module whose own runtime answers it", async () => {
    const root = await demoWorkspace();
    const table = await RuntimeNameTable.read(root, "apps/demo");
    if (!table) throw new Error("the demo app has no generated client runtime");
    const recorded = (await Bun.file(recordedPath).json()) as Record<string, string[]>;
    expect(Object.fromEntries(runtimeFamilies.map((family) => [family, table.keysOf(family)]))).toEqual(
      Object.fromEntries(
        runtimeFamilies.map((family) => [family, recorded[family === "fetch" ? "FetchClient.claimsOf" : family]]),
      ),
    );
    const modules = (await evaluate(root, moduleKeysScript)) as Record<
      string,
      Partial<Record<RuntimeFamily, string[]>>
    >;
    const answeredByBase = (family: RuntimeFamily, key: string) =>
      baseModules.some((module) => modules[module]?.[family]?.includes(key));
    const misses = runtimeFamilies.flatMap((family) => [
      ...table.keysOf(family).flatMap((key) => {
        const entry = table.lookup(family, key);
        return [
          ...(entry?.base && !answeredByBase(family, key)
            ? [`${family}.${key} is a base name no base runtime has`]
            : []),
          ...(entry?.owners ?? [])
            .filter(({ module }) => !modules[module]?.[family]?.includes(key))
            .map(({ scope, module }) => `${family}.${key} is owned by ${scope}/${module}, whose own runtime lacks it`),
        ];
      }),
      ...Object.entries(modules).flatMap(([refName, keys]) =>
        (keys[family] ?? [])
          .filter((key) => {
            const entry = table.lookup(family, key);
            return baseModules.includes(refName)
              ? !entry?.base
              : !entry?.owners.some(({ module }) => module === refName);
          })
          .map((key) => `${family}.${key} is answered by ${refName}'s own runtime, which does not own it`),
      ),
    ]);
    expect(misses).toEqual([]);
    const owners = runtimeFamilies.flatMap((family) =>
      table.keysOf(family).flatMap((key) => table.lookup(family, key)?.owners ?? []),
    );
    expect([...new Set(owners.map(({ scope, module }) => `${scope}/${module}`))].sort()).toEqual([
      "apps/demo/demo",
      "apps/demo/item",
      "libs/kit/tag",
    ]);
  }, 120_000);
});
const writeShopWorkspace = (app: string, lib: string) =>
  writeWorkspace({ app, lib, libFiles: stockFiles, appFiles: shopFilesOf(lib) });

//? Rewrites files instead of redirecting with a runtime `Bun.plugin`, under which Bun 1.4 leaves macro calls un-inlined.
const pointScopes = async (root: string, scopes: string[], targets: Record<string, string>) => {
  for (const scope of scopes)
    for (const [file, target] of Object.entries(targets))
      await writeText(path.join(root, scope, "lib", file), `export * from "${target}";\n`);
};

const runtimeKeysScript = (app: string, { browser = false } = {}) => `
${browser ? `Object.assign(globalThis, { window: globalThis, location: new URL("http://localhost:4200/") });\n` : ""}const { FetchClient } = await import("akanjs/fetch");
const { fetch, sig } = await import("./apps/${app}/lib/useClient.ts");
const { st } = await import("./apps/${app}/lib/st.ts");
const serializedSignal = fetch.serializedSignal;
console.log(JSON.stringify({
  "st.get": Object.keys(st.get()),
  "st.do": Object.keys(st.do),
  "st.use": Object.keys(st.use),
  "st.slice": Object.keys(st.slice),
  "fetch.slice": Object.keys(fetch.slice),
  sig: Object.keys(sig),
  "fetch.serializedSignal": Object.keys(serializedSignal),
  "FetchClient.claimsOf": Object.entries(serializedSignal).flatMap(([refName, signal]) =>
    FetchClient.claimsOf(refName, signal).handlers.map(({ key }) => key),
  ),
}));
`;

const lonePieceScript = (app: string, lib: string, piece: string) => `
const { StoreRegistry, st } = await import("akanjs/store");
const storesBefore = new Set(StoreRegistry.stores.keys());
await import("./apps/${app}/lib/__client/${piece}.st.ts");
const appPage = await import("./apps/${app}/lib/usePage.ts");
const libPage = await import("./libs/${lib}/lib/usePage.ts");
const moduleActions = ["pickLabel", "loadItemNote", "refreshItemCount"];
const moduleState = ["label", "noteDraft", "itemCount", "noteText"];
console.log(JSON.stringify({
  stores: [...StoreRegistry.stores.keys()].filter((key) => !storesBefore.has(key)),
  actions: moduleActions.filter((key) => key in st.do),
  state: moduleState.filter((key) => key in st.get()),
  appSignal: Object.keys(appPage.fetch.ownSerializedSignal),
  libSignal: Object.keys(libPage.fetch.ownSerializedSignal),
}));
`;

const basePieceScript = (app: string) => `
const { ConstantRegistry } = await import("akanjs/constant");
const { fetch } = await import("./apps/${app}/lib/usePage.ts");
await import("./apps/${app}/lib/__client/_base.fetch.ts");
console.log(JSON.stringify({
  signal: Object.keys(fetch.ownSerializedSignal),
  ping: typeof fetch.ping,
  constants: ["item"].filter((name) => ConstantRegistry.getDatabase(name, { allowEmpty: true })),
}));
`;

const keptByWholeScript = (app: string) => `
const { st } = await import("akanjs/store");
await import("./apps/${app}/lib/__client/demo.st.ts");
const pickLabel = st.do.pickLabel;
await pickLabel("picked");
await import("./apps/${app}/lib/st.ts");
console.log(JSON.stringify({ samePickLabel: st.do.pickLabel === pickLabel, label: st.get().label }));
`;

const appStoreAloneScript = (app: string) => `
const { StoreRegistry } = await import("akanjs/store");
const { ItemStore } = await import("./apps/${app}/lib/item/item.store.ts");
StoreRegistry.register(ItemStore);
const actions = ItemStore[Symbol.for("akan.action")];
console.log(JSON.stringify({ actions: ["refreshItemCount", "loadItemNote"].filter((key) => key in actions) }));
`;

const orderPath = path.join(import.meta.dir, "clientRuntimeKeyOrder.fixture.json");
const howToRecordOrder =
  "The order of the keys an app's whole client runtime answers no longer matches clientRuntimeKeyOrder.fixture.json. " +
  "If the change is intended, record it with AKAN_RECORD_CLIENT_RUNTIME_KEYS=1 and review the fixture's diff.";

//? A workspace per test: the temp root goes after each test, and the scan caches an app or lib by name.
const uploadFilesOf = () => {
  const file = kitModuleNamed("file", "File");
  const user = kitModuleNamed("user", "User");
  return {
    ...stockFiles,
    ...file,
    ...user,
    "lib/file/file.signal.ts": (file["lib/file/file.signal.ts"] ?? "")
      .replace('import { Int } from "akanjs/base";', 'import { Int, Upload } from "akanjs/base";')
      .replace('import * as srv from "../srv";', 'import * as cnst from "../cnst";\nimport * as srv from "../srv";')
      .replace("({ query }) => ({", "({ query, mutation }) => ({")
      .replace(
        "  fileCount:",
        `  addFiles: mutation([cnst.File], { guards: [Public], fileUpload: true, mcp: false })
    .body("files", [Upload])
    .exec(() => []),
  fileCount:`,
      ),
    "lib/user/user.constant.ts": (user["lib/user/user.constant.ts"] ?? "")
      .replace(
        'import { via } from "akanjs/constant";',
        'import { via } from "akanjs/constant";\n\nimport { File } from "../file/file.constant";',
      )
      .replace("  name: field(String),", "  name: field(String),\n  image: field(File, { nullable: true }),"),
  };
};

const uploadSetterScript = (lib: string) => `
const { st } = await import("akanjs/store");
await import("./libs/${lib}/lib/__client/user.st.ts");
const page = await import("./libs/${lib}/lib/usePage.ts");
console.log(JSON.stringify({
  upload: typeof st.do.uploadImageOnUser,
  signal: Object.keys(page.fetch.ownSerializedSignal).sort(),
}));
`;

const routeRuntimeScript = (app: string, pieces: string[]) => `
const { StoreRegistry } = await import("akanjs/store");
const storesBefore = new Set(StoreRegistry.stores.keys());
${pieces.map((piece) => `await import("./${piece}.ts");`).join("\n")}
const page = await import("./apps/${app}/lib/usePage.ts");
console.log(JSON.stringify({
  stores: [...StoreRegistry.stores.keys()].filter((key) => !storesBefore.has(key)).sort(),
  signal: Object.keys(page.fetch.ownSerializedSignal).sort(),
}));
`;

describe("an app's client runtime pieces", () => {
  test("leave the whole client runtime answering its keys in the order it did before the pieces, in a browser and outside one", async () => {
    const { root } = await writeShopWorkspace("bazaar", "crate");
    const order = {
      node: await evaluate(root, runtimeKeysScript("bazaar"), "bazaar"),
      browser: await evaluate(root, runtimeKeysScript("bazaar", { browser: true }), "bazaar"),
    };
    if (process.env.AKAN_RECORD_CLIENT_RUNTIME_KEYS === "1")
      await Bun.write(orderPath, `${JSON.stringify(order, null, 2)}\n`);
    expect(order, howToRecordOrder).toEqual(await Bun.file(orderPath).json());
  }, 120_000);

  test("give each module a fetch piece for its signal and a store piece for its store, and leave with the module", async () => {
    const { root, app } = await writeShopWorkspace("shop", "stock");
    const appPieces = path.join(root, "apps/shop/lib/__client");
    const read = (file: string) => Bun.file(path.join(appPieces, file)).text();
    const scopePieces = ["_base.fetch.ts", "_st.ts", "_useClient.ts", "audit.fetch.ts"];
    const modulePieces = ["demo.fetch.ts", "demo.st.ts", "item.cnst.ts", "item.fetch.ts", "item.st.ts", "note.st.ts"];
    const references = ["item.ref.ts", "refs.ts"];
    expect((await readdir(appPieces)).sort()).toEqual(
      [...scopePieces, ...modulePieces, "ping.fetch.ts", ...references].sort(),
    );
    expect((await readdir(path.join(root, "libs/stock/lib/__client"))).sort()).toEqual([
      ...scopePieces,
      "item.cnst.ts",
      "item.fetch.ts",
      "item.st.ts",
    ]);
    expect(await read("item.cnst.ts")).toContain(
      'import { item as lib0 } from "@libs/stock/lib/__client/item.cnst";\nimport * as cnst from "../item/item.constant";\n\nloadedAfter(lib0);\nexport const item = ConstantRegistry.buildModel("item" as const, cnst.ItemInput,',
    );
    expect(await read("item.cnst.ts")).toEndWith(', "shop");\nexport { item as loaded };\n');
    expect(await read("_base.fetch.ts")).not.toContain("@libs/");
    expect(await read("_base.fetch.ts")).toContain('getSerializedSignalOf("base")');
    expect(await read("audit.fetch.ts")).toContain(
      'import { loaded as lib0 } from "@libs/stock/lib/__client/audit.fetch";',
    );
    expect(await read("item.fetch.ts")).toContain(
      'import { loaded as lib0 } from "@libs/stock/lib/__client/item.fetch";\nimport { loaded as cnst0 } from "./item.cnst";',
    );
    expect(await read("item.fetch.ts")).toContain(
      "\nexport const loaded = FetchClient.build<typeof signal>([lib0, cnst0], ",
    );
    expect(await read("item.fetch.ts")).not.toContain("loadedAfter");
    expect(await read("ping.fetch.ts")).not.toContain("@libs/");
    expect(await read("ping.fetch.ts")).toContain('getSerializedSignalOf("ping")');
    expect(await read("demo.st.ts")).toContain('import { loaded as fetch0 } from "./demo.fetch";');
    expect(await read("demo.st.ts")).toContain('import { DemoStore } from "../_demo/demo.store";');
    expect(await read("item.st.ts")).toContain(
      'import { loaded as cnst0 } from "./item.cnst";\nimport { loaded as fetch0 } from "./item.fetch";\nimport { item as lib0 } from "@libs/stock/lib/__client/item.st";\nimport { ItemStore } from "../item/item.store";\n\nloadedAfter(cnst0, fetch0, lib0);\nexport const item = StoreRegistry.register(ItemStore);',
    );
    expect(await read("note.st.ts")).not.toContain(".fetch");
    expect(await read("note.st.ts")).not.toContain("loadedAfter");
    expect(await read("item.ref.ts")).toBe('\n"use client";\n\nexport const reference = "item";\n');
    expect(await read("refs.ts")).toBe(
      '\nimport { FetchClient } from "akanjs/fetch";\nimport { reference as ref0 } from "./item.ref";\n\nif (process.env.AKAN_PUBLIC_RENDER_ENV !== "csr") FetchClient.setModelRuntimes({ "item": ref0 });\n',
    );
    expect((await read("_useClient.ts")).match(/(?<=from "\.\/)[^"]+(?=";)/g)).toEqual([
      "_base.fetch",
      "item.fetch",
      "audit.fetch",
      "demo.fetch",
      "ping.fetch",
    ]);
    expect(await read("_useClient.ts")).toContain("\nloadedAfter(base, module0, module1, module2, module3);\n");
    expect(await read("_st.ts")).toContain('import { RootStore as stock } from "@libs/stock/lib/__client/_st";');
    expect(await read("_st.ts")).toContain('import { sig } from "./_useClient";');
    expect(await read("_st.ts")).toContain("\nloadedAfter(sig);\n");
    for (const whole of ["useClient.ts", "st.ts", "usePage.ts"])
      expect(await Bun.file(path.join(root, "apps/shop/lib", whole)).text()).not.toContain("__client");

    await rm(path.join(root, "apps/shop/lib/_ping"), { recursive: true });
    await writeText(path.join(appPieces, "stale.st.ts"), "export {};\n");
    await app.scan({ refresh: true });
    expect((await readdir(appPieces)).sort()).toEqual([...scopePieces, ...modulePieces, ...references].sort());
    expect(await read("_useClient.ts")).not.toContain("ping");
  }, 120_000);

  test("load one module's store piece with only that module's store and descriptors, lib modules included", async () => {
    const { root } = await writeShopWorkspace("mall", "depot");
    expect(await evaluate(root, lonePieceScript("mall", "depot", "demo"), "mall")).toEqual({
      stores: ["demo"],
      actions: ["pickLabel"],
      state: ["label"],
      appSignal: ["demo"],
      libSignal: [],
    });
    expect(await evaluate(root, keptByWholeScript("mall"), "mall")).toEqual({ samePickLabel: true, label: "picked" });
    await pointScopes(root, ["apps/mall", "libs/depot"], { "useClient.ts": "./usePage" });
    expect(await evaluate(root, lonePieceScript("mall", "depot", "item"), "mall")).toEqual({
      stores: ["item"],
      actions: ["loadItemNote", "refreshItemCount"],
      state: ["noteDraft", "itemCount"],
      appSignal: ["item"],
      libSignal: ["item"],
    });
  }, 120_000);

  test("load the framework's own descriptors beside the page runtime without the app's constants", async () => {
    const { root } = await writeShopWorkspace("kiosk", "shelf");
    expect(await evaluate(root, basePieceScript("kiosk"), "kiosk")).toEqual({
      signal: ["base", "agent"],
      ping: "function",
      constants: [],
    });
  }, 120_000);

  test("let an app store file imported on its own keep the actions of the lib store it extends", async () => {
    const { root } = await writeShopWorkspace("plaza", "cargo");
    expect(await evaluate(root, appStoreAloneScript("plaza"), "plaza")).toEqual({
      actions: ["refreshItemCount", "loadItemNote"],
    });
  }, 120_000);

  test("load the upload module's descriptors before a store whose model holds a file, so its piece alone has the upload action", async () => {
    const { root } = await writeWorkspace({
      app: "studio",
      lib: "locker",
      libFiles: uploadFilesOf(),
      appFiles: shopFilesOf("locker"),
    });
    const piece = await Bun.file(path.join(root, "libs/locker/lib/__client/user.st.ts")).text();
    expect(piece).toContain(
      'import { loaded as fetch0 } from "./file.fetch";\nimport { loaded as fetch1 } from "./user.fetch";\n',
    );
    expect(piece).toContain(
      'import { loaded as cnst0 } from "./user.cnst";\nimport { loaded as fetch0 } from "./file.fetch";\n',
    );
    expect(piece).toContain(
      "\nloadedAfter(cnst0, fetch0, fetch1);\nexport const user = StoreRegistry.register(UserStore);",
    );
    expect(await Bun.file(path.join(root, "libs/locker/lib/__client/item.st.ts")).text()).not.toContain("file.fetch");
    await pointScopes(root, ["apps/studio", "libs/locker"], { "useClient.ts": "./usePage" });
    expect(await evaluate(root, uploadSetterScript("locker"), "studio")).toEqual({
      upload: "function",
      signal: ["file", "user"],
    });
  }, 120_000);

  test("say which sync to run again when a scope's modules cannot be read, since its store files then load no upload descriptors first", async () => {
    const saidWhenSynced = async (app: string, lib: string) => {
      const warnings: string[] = [];
      const warn = spyOn(Logger.prototype, "warn").mockImplementation((message: string) => {
        warnings.push(message);
      });
      const readScopes = spyOn(RuntimeNameTable, "readScopes").mockRejectedValue(
        new Error("user.constant.ts is unreadable"),
      );
      try {
        const { root } = await writeWorkspace({
          app,
          lib,
          libFiles: uploadFilesOf(),
          appFiles: shopFilesOf(lib),
        });
        const piece = await Bun.file(path.join(root, `libs/${lib}/lib/__client/user.st.ts`)).text();
        expect(piece).not.toContain("file.fetch");
      } finally {
        readScopes.mockRestore();
        warn.mockRestore();
      }
      return warnings.filter((message) => message.includes("[client-runtime]"));
    };

    const said = await saidWhenSynced("depot", "hangar");
    expect(said.find((message) => message.includes("libs/hangar/lib/__client"))).toContain(
      "(user.constant.ts is unreadable)",
    );
    expect(said.find((message) => message.includes("libs/hangar/lib/__client"))).toContain("Run `akan sync hangar`");
    expect(said.some((message) => message.includes("Run `akan sync depot`"))).toBe(true);
  }, 120_000);

  test("give a client file exactly the pieces of the modules it names, each generated and each loading only its module", async () => {
    const { root } = await writeShopWorkspace("outlet", "pallet");
    const runtime = await RouteRuntime.read(root, "apps/outlet");
    if (!runtime) throw new Error("the fixture app has no assembled runtime pieces");
    const file = "apps/outlet/ui/Card.tsx";
    const text =
      'import { fetch, st } from "@apps/outlet/client";\nexport const Card = () => [st.use.label(), fetch.pingAt()];\n';
    const verdict = RuntimeUse.analyze({ fileName: file, text }, runtime.table);
    const result = runtime.transform(text, path.join(root, file));

    expect(
      verdict.resolvable ? new Set(verdict.owners.map(({ module, needs }) => `${module} ${needs}`)) : null,
    ).toEqual(new Set(["demo store", "ping descriptor"]));
    expect(result?.pieces).toEqual([
      "apps/outlet/lib/__client/demo.fetch",
      "apps/outlet/lib/__client/ping.fetch",
      "apps/outlet/lib/__client/demo.st",
    ]);
    await pointScopes(root, ["apps/outlet", "libs/pallet"], { "useClient.ts": "./usePage" });
    expect(await evaluate(root, routeRuntimeScript("outlet", result?.pieces ?? []), "outlet")).toEqual({
      stores: ["demo"],
      signal: ["demo", "ping"],
    });
  }, 120_000);

  test("bundle for a browser with each named module's descriptors once for each scope declaring its signal, no other module's and nothing its signal or service runs on the server, by the macro or by descriptors read once", async () => {
    const files: Record<string, string> = shopFilesOf("trolley");
    const pingSignal = "lib/_ping/ping.signal.ts";
    const pingService = "lib/_ping/ping.service.ts";
    const temp = await writeWorkspace({
      app: "stall",
      lib: "trolley",
      libFiles: stockFiles,
      appFiles: {
        ...files,
        [pingSignal]: `${files[pingSignal]}`.replace('.exec(() => "")', '.exec(() => "ran-on-the-server")'),
        [pingService]: `${files[pingService]}`.replace(
          ")) {}",
          ')) {\n  pingNow() {\n    return "served-on-the-server";\n  }\n}',
        ),
        "ui/Card.tsx":
          'import { fetch, st } from "@apps/stall/client";\nexport const Card = () => [st.use.label(), fetch.pingAt()];\n',
        "ui/Tile.tsx": 'import { fetch } from "@apps/stall/client";\nexport const Tile = () => fetch.pingAt();\n',
        "ui/Count.tsx": 'import { st } from "@apps/stall/client";\nexport const Count = () => st.use.itemCount();\n',
      },
    });
    for (const descriptors of [false, true]) {
      const { outputs, answered } = await bundleForBrowser(
        temp.root,
        "stall",
        ["Card", "Tile", "Count"].map((name) => `apps/stall/ui/${name}.tsx`),
        { descriptors },
      );
      const bundled = (await Promise.all(outputs.map((output) => Bun.file(output).text()))).join("\n");
      const descriptorsOf = (endpoint: string) =>
        bundled.match(new RegExp(`\\b${endpoint}"?: \\{\\s*"?type"?: "`, "g"))?.length ?? 0;

      expect(outputs.length).toBeGreaterThan(3);
      expect(answered > 0).toBe(descriptors);
      expect(["pingAt", "itemCount", "auditTrail"].map(descriptorsOf)).toEqual([1, 2, 0]);
      expect(bundled).not.toContain("ran-on-the-server");
      expect(bundled).not.toContain("served-on-the-server");
    }
  }, 120_000);

  test("answer each build's pieces from its signals as they are then, so an edit between two builds in one process ships the new descriptors", async () => {
    const temp = await writeWorkspace({
      app: "booth",
      lib: "hamper",
      libFiles: stockFiles,
      appFiles: {
        ...shopFilesOf("hamper"),
        "ui/Tile.tsx": 'import { fetch } from "@apps/booth/client";\nexport const Tile = () => fetch.pingAt();\n',
      },
    });
    const { outputs, answered, rebuilt } = await bundleForBrowser(temp.root, "booth", ["apps/booth/ui/Tile.tsx"], {
      descriptors: true,
      editBetween: {
        file: "apps/booth/lib/_ping/ping.signal.ts",
        from: "query(String, { guards",
        to: "query(String, { nullable: true, guards",
      },
    });
    const returnsOf = async (files: string[]) => {
      const bundled = (await Promise.all(files.map((file) => Bun.file(file).text()))).join("\n");
      return bundled
        .match(/\bpingAt"?: \{[^}]*?returns"?: \{([^}]*)\}/)?.[1]
        ?.replaceAll(/"(\w+)":/g, "$1:")
        .replaceAll(/\s+/g, " ")
        .trim();
    };

    expect([answered > 0, (rebuilt?.answered ?? 0) > 0]).toEqual([true, true]);
    expect([await returnsOf(outputs), await returnsOf(rebuilt?.outputs ?? [])]).toEqual([
      'refName: "String"',
      'refName: "String", nullable: true',
    ]);
  }, 120_000);

  test("assemble the same store, fetch and signal keys as the whole client runtime, in a browser and outside one", async () => {
    const { root } = await writeShopWorkspace("arcade", "vault");
    const evaluateBoth = async () => ({
      node: await evaluate(root, runtimeKeysScript("arcade"), "arcade"),
      browser: await evaluate(root, runtimeKeysScript("arcade", { browser: true }), "arcade"),
    });
    const sorted = (keys: Record<string, Record<string, unknown>>) =>
      Object.fromEntries(
        Object.entries(keys).map(([env, byKey]) => [
          env,
          Object.fromEntries(Object.entries(byKey).map(([key, value]) => [key, [...(value as string[])].sort()])),
        ]),
      );
    const whole = await evaluateBoth();
    await pointScopes(root, ["apps/arcade", "libs/vault"], {
      "useClient.ts": "./__client/_useClient",
      "st.ts": "./__client/_st",
    });
    expect(sorted(await evaluateBoth())).toEqual(sorted(whole));
  }, 120_000);
});
