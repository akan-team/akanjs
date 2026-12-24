import { mkdir, realpath, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createTempApp, tempRoots, writeJson, writeText } from "../test/testHelpers";

export const trackRoot = tempRoots();
export const akanjsRoot = path.resolve(import.meta.dir, "../../../akanjs");

export const option = `import { AkanOption } from "akanjs/server";
import type { LibOptions } from "./srv";

export type ModulesOptions = LibOptions & { [key: string]: unknown };

export const option = new AkanOption<ModulesOptions>();
`;

export const kitFiles: Record<string, string> = {
  "common/kitLabel.ts": 'export const kitLabel = "kit";\n',
  "lib/option.ts": option,
  "lib/item/item.constant.ts": `import { via } from "akanjs/constant";

export class ItemInput extends via((field) => ({
  name: field(String),
})) {}

export class ItemObject extends via(ItemInput, (field) => ({})) {}

export class LightItem extends via(ItemObject, ["name"] as const, (resolve) => ({})) {}

export class Item extends via(ItemObject, LightItem, (resolve) => ({})) {}

export class ItemInsight extends via(Item, (field) => ({})) {}
`,
  "lib/item/item.dictionary.ts": `import { modelDictionary } from "akanjs/dictionary";

import type { Item, ItemInsight } from "./item.constant";
import type { ItemFilter } from "./item.document";
import type { ItemEndpoint, ItemSlice } from "./item.signal";

export const dictionary = modelDictionary(["en", "ko"])
  .of((t) => t(["Item", "아이템"]).desc(["Something listed", "목록의 항목"]))
  .model<Item>((t) => ({
    name: t(["Name", "이름"]).desc(["What the item is called", "항목 이름"]),
  }))
  .insight<ItemInsight>((t) => ({}))
  .query<ItemFilter>((fn) => ({}))
  .sort<ItemFilter>((t) => ({}))
  .slice<ItemSlice>((fn) => ({
    inPublic: fn(["Item In Public", "공개 항목"]).desc(["Every item", "모든 항목"]).arg((t) => ({})),
  }))
  .endpoint<ItemEndpoint>((fn) => ({
    itemCount: fn(["Item Count", "항목 수"]).desc(["How many items there are", "항목 수"]),
  }))
  .translate({});
`,
  "lib/item/item.document.ts": `import { by, from, into } from "akanjs/document";

import * as cnst from "../cnst";

export class ItemFilter extends from(cnst.Item, (filter) => ({ query: {}, sort: {} })) {}

export class Item extends by(cnst.Item) {}

export class ItemModel extends into(Item, ItemFilter, cnst.item, () => ({})) {}
`,
  "lib/item/item.service.ts": `import { serve } from "akanjs/service";

import * as db from "../db";

export class ItemService extends serve(db.item, () => ({})) {}
`,
  "lib/item/item.signal.ts": `import { Int } from "akanjs/base";
import { endpoint, internal, Public, slice } from "akanjs/signal";

import * as srv from "../srv";

export class ItemInternal extends internal(srv.item, () => ({})) {}

export class ItemSlice extends slice(
  srv.item,
  { guards: { root: Public, get: Public, cru: Public }, mcp: false },
  (init) => ({
    inPublic: init({ guards: [Public], mcp: false }).exec(function () {
      return this.itemService.queryAny();
    }),
  }),
) {}

export class ItemEndpoint extends endpoint(srv.item, ({ query }) => ({
  itemCount: query(Int, { guards: [Public], mcp: false }).exec(() => 0),
})) {}
`,
  "lib/item/item.store.ts": `import { store } from "akanjs/store";

import { fetch, sig } from "../useClient";

export class ItemStore extends store(sig.item, () => ({ itemCount: 0 })) {
  async refreshItemCount() {
    this.set({ itemCount: await fetch.itemCount() });
  }
}
`,
};

export const demoFiles: Record<string, string> = {
  "lib/option.ts": option,
  "lib/item/item.constant.ts": `import { via } from "akanjs/constant";

import { item } from "../__lib/lib.constant";

export class ItemInput extends via((field) => ({}), ...item.inputs) {}

export class ItemObject extends via(ItemInput, (field) => ({ note: field(String, { default: "" }) }), ...item.objects) {}

export class LightItem extends via(ItemObject, ["note"] as const, (resolve) => ({}), ...item.lights) {}

export class Item extends via(ItemObject, LightItem, (resolve) => ({}), ...item.models) {}

export class ItemInsight extends via(Item, (field) => ({}), ...item.insights) {}
`,
  "lib/item/item.dictionary.ts": `import { modelDictionary } from "akanjs/dictionary";

import { item } from "../__lib/lib.dictionary";
import type { Item } from "./item.constant";
import type { ItemEndpoint, ItemSlice } from "./item.signal";

export const dictionary = modelDictionary(["en", "ko"], ...item.dictionaries)
  .model<Item>((t) => ({
    note: t(["Note", "메모"]).desc(["What the app adds to an item", "앱이 항목에 덧붙이는 메모"]),
  }))
  .slice<ItemSlice>((fn) => ({
    withNote: fn(["Item With Note", "메모가 있는 항목"]).desc(["Items with a note", "메모가 있는 항목"]).arg((t) => ({})),
  }))
  .endpoint<ItemEndpoint>((fn) => ({
    itemNote: fn(["Item Note", "항목 메모"]).desc(["The note of the latest item", "최근 항목의 메모"]),
  }))
  .translate({});
`,
  "lib/item/item.document.ts": `import { by, from, into } from "akanjs/document";

import { item } from "../__lib/lib.document";
import * as cnst from "../cnst";

export class ItemFilter extends from(cnst.Item, (filter) => ({ query: {}, sort: {} }), ...item.filters) {}

export class Item extends by(cnst.Item, ...item.docs) {}

export class ItemModel extends into(Item, ItemFilter, cnst.item, () => ({}), ...item.models) {}
`,
  "lib/item/item.service.ts": `import { serve } from "akanjs/service";

import { item } from "../__lib/lib.service";
import * as db from "../db";

export class ItemService extends serve(db.item, () => ({}), ...item.services) {}
`,
  "lib/item/item.signal.ts": `import { endpoint, internal, Public, slice } from "akanjs/signal";

import { item } from "../__lib/lib.signal";
import * as srv from "../srv";

export class ItemInternal extends internal(srv.item, () => ({}), ...item.internals) {}

export class ItemSlice extends slice(
  srv.item,
  { guards: { root: Public, get: Public, cru: Public }, mcp: false },
  (init) => ({
    withNote: init({ guards: [Public], mcp: false }).exec(function () {
      return this.itemService.queryAny();
    }),
  }),
  ...item.slices,
) {}

export class ItemEndpoint extends endpoint(
  srv.item,
  ({ query }) => ({
    itemNote: query(String, { guards: [Public], mcp: false }).exec(() => ""),
  }),
  ...item.endpoints,
) {}
`,
  "lib/item/item.store.ts": `import { store } from "akanjs/store";

import { item } from "../__lib/lib.store";
import { fetch, sig } from "../useClient";

export class ItemStore extends store(sig.item, () => ({ noteDraft: "" }), ...item.stores) {
  async loadItemNote() {
    this.set({ noteDraft: await fetch.itemNote() });
  }
}
`,
  "lib/_demo/demo.dictionary.ts": `import { serviceDictionary } from "akanjs/dictionary";

import type { DemoEndpoint } from "./demo.signal";

export const dictionary = serviceDictionary(["en", "ko"])
  .endpoint<DemoEndpoint>((fn) => ({
    ping: fn(["Ping", "핑"]),
  }))
  .translate({});
`,
  "lib/_demo/demo.service.ts": `import { serve } from "akanjs/service";

export class DemoService extends serve("demo" as const, () => ({})) {}
`,
  "lib/_demo/demo.signal.ts": `import { endpoint, internal, Public } from "akanjs/signal";

import * as srv from "../srv";

export class DemoInternal extends internal(srv.demo, () => ({})) {}

export class DemoEndpoint extends endpoint(srv.demo, ({ query }) => ({
  ping: query(String, { guards: [Public], mcp: false }).exec(() => "pong"),
})) {}
`,
  "lib/_demo/demo.store.ts": `import { kitLabel } from "@libs/kit/common";
import { store } from "akanjs/store";

export class DemoStore extends store("demo" as const, () => ({ label: kitLabel })) {
  pickLabel(label: string) {
    this.set({ label });
  }
}
`,
};

export const kitModuleNamed = (name: string, Name: string) =>
  Object.fromEntries(
    Object.entries(kitFiles)
      .filter(([file]) => file.startsWith("lib/item/"))
      .map(([file, content]) => [
        file.replaceAll("item", name),
        content.replaceAll("item", name).replaceAll("Item", Name),
      ]),
  );

export const writeWorkspace = async ({
  app = "demo",
  lib = "kit",
  libFiles = { ...kitFiles, ...kitModuleNamed("tag", "Tag") },
  appFiles = demoFiles,
  kept = false,
  moreLibs = {} as Record<string, Record<string, string>>,
  scanned = true,
} = {}) => {
  const created = await createTempApp(app, await realpath(os.tmpdir()));
  const temp = kept ? created : trackRoot(created);
  const { root } = temp;
  await mkdir(path.join(root, "node_modules"), { recursive: true });
  await symlink(akanjsRoot, path.join(root, "node_modules/akanjs"));
  await writeJson(path.join(root, "tsconfig.json"), {
    compilerOptions: { target: "ESNext", paths: { "@apps/*": ["./apps/*"], "@libs/*": ["./libs/*"] } },
    references: [],
  });
  await writeJson(path.join(root, "apps", app, "tsconfig.json"), { extends: "../../tsconfig.json" });
  for (const [name, files] of Object.entries({ [lib]: libFiles, ...moreLibs })) {
    const dir = path.join(root, "libs", name);
    await writeJson(path.join(dir, "tsconfig.json"), { extends: "../../tsconfig.json" });
    await writeJson(path.join(dir, "package.json"), { type: "module", name: `@${name}`, version: "0.0.1" });
    await writeText(path.join(dir, "akan.config.ts"), "export default {};\n");
    await writeText(path.join(dir, "lib/__scalar/.keep"), "");
    for (const [file, content] of Object.entries(files)) await writeText(path.join(dir, file), content);
  }
  for (const [file, content] of Object.entries(appFiles)) await writeText(path.join(root, "apps", app, file), content);
  if (scanned) await temp.app.scan();
  return temp;
};

export const evaluate = async (root: string, script: string, appName = "demo") => {
  const proc = Bun.spawn([process.execPath, "-e", script], {
    cwd: root,
    env: {
      ...process.env,
      AKAN_PUBLIC_APP_NAME: appName,
      AKAN_PUBLIC_REPO_NAME: "repo",
      AKAN_PUBLIC_SERVE_DOMAIN: "localhost",
      AKAN_PUBLIC_ENV: "local",
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [code, stdout, stderr] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  if (code !== 0) throw new Error(`the generated runtime did not load:\n${stderr}`);
  return JSON.parse(stdout.trim().split("\n").at(-1) ?? "{}") as Record<string, unknown>;
};

export const serviceFiles = (name: string, endpointName: string): Record<string, string> => {
  const Name = name.charAt(0).toUpperCase() + name.slice(1);
  return {
    [`lib/_${name}/${name}.dictionary.ts`]: `import { serviceDictionary } from "akanjs/dictionary";

import type { ${Name}Endpoint } from "./${name}.signal";

export const dictionary = serviceDictionary(["en", "ko"])
  .endpoint<${Name}Endpoint>((fn) => ({
    ${endpointName}: fn(["${Name}", "${Name}"]),
  }))
  .translate({});
`,
    [`lib/_${name}/${name}.service.ts`]: `import { serve } from "akanjs/service";

export class ${Name}Service extends serve("${name}" as const, () => ({})) {}
`,
    [`lib/_${name}/${name}.signal.ts`]: `import { endpoint, internal, Public } from "akanjs/signal";

import * as srv from "../srv";

export class ${Name}Internal extends internal(srv.${name}, () => ({})) {}

export class ${Name}Endpoint extends endpoint(srv.${name}, ({ query }) => ({
  ${endpointName}: query(String, { guards: [Public], mcp: false }).exec(() => ""),
})) {}
`,
  };
};

//? `audit` follows `item` in the lib's signal, so an app that extends `item` shows whether its pieces keep that order.
export const stockFiles = { ...kitFiles, ...serviceFiles("audit", "auditTrail") };
export const shopFilesOf = (lib: string) => ({
  ...Object.fromEntries(
    Object.entries(demoFiles).map(([file, content]) => [file, content.replaceAll("@libs/kit/", `@libs/${lib}/`)]),
  ),
  ...serviceFiles("ping", "pingAt"),
  "lib/_note/note.dictionary.ts": `import { serviceDictionary } from "akanjs/dictionary";

export const dictionary = serviceDictionary(["en", "ko"]).translate({});
`,
  "lib/_note/note.store.ts": `import { store } from "akanjs/store";

export class NoteStore extends store("note" as const, () => ({ noteText: "" })) {}
`,
});

export const devkitFile = (file: string) => JSON.stringify(path.resolve(import.meta.dir, "..", file));

export interface BundleOptions {
  descriptors?: boolean;
  editBetween?: { file: string; from: string; to: string };
}

export interface Bundled {
  outputs: string[];
  pages: string[];
  answered: number;
}

export const bundleScript = (
  root: string,
  appName: string,
  entries: string[],
  { descriptors = false, editBetween }: BundleOptions,
) => `
const path = await import("node:path");
const { AppExecutor } = await import(${devkitFile("executors/appExecutor.ts")});
const { WorkspaceExecutor } = await import(${devkitFile("executors/workspaceExecutor.ts")});
const { createBarrelImportsPlugin } = await import(${devkitFile("transforms/barrelImportsPlugin.ts")});
const { RouteRuntime } = await import(${devkitFile("transforms/routeRuntime.ts")});
const { SignalDescriptors } = await import(${devkitFile("transforms/signalDescriptors.ts")});
const [root, appName, entries, withDescriptors, edit] = ${JSON.stringify([root, appName, entries, descriptors, editBetween ?? null])};
const app = AppExecutor.from(new WorkspaceExecutor({ workspaceRoot: root, repoName: "repo" }), appName);
const routeRuntime = await RouteRuntime.read(root, "apps/" + appName);
if (!routeRuntime) throw new Error("the fixture app has no assembled runtime pieces");
const build = async (outdir) => {
  let answered = 0;
  const signalDescriptors = new SignalDescriptors(root, routeRuntime.table.layers.map(({ scope }) => scope));
  const inline = signalDescriptors.inline.bind(signalDescriptors);
  signalDescriptors.inline = async (...args) => {
    const contents = await inline(...args);
    if (contents !== null) answered += 1;
    return contents;
  };
  const built = await Bun.build({
    entrypoints: entries.map((entry) => path.join(root, entry)),
    target: "browser",
    splitting: true,
    root,
    outdir: path.join(root, "bundled", outdir),
    define: { "process.env.AKAN_PUBLIC_APP_NAME": JSON.stringify(appName) },
    plugins: [
      ...(withDescriptors ? [signalDescriptors.pluginOf()] : []),
      await createBarrelImportsPlugin(app, { routeRuntime, modelRuntime: routeRuntime.wholeSource }),
    ],
  });
  return {
    outputs: built.outputs.map((output) => output.path),
    pages: built.outputs
      .filter(({ kind }) => kind === "entry-point")
      .map((output) => path.relative(root, output.path).split(path.sep).join("/")),
    answered,
  };
};
const outdir = entries.join("+").replaceAll(/[^\\w+]/g, "-") + (withDescriptors ? "-descriptors" : "");
const built = await build(outdir);
if (edit) {
  const file = path.join(root, edit.file);
  await Bun.write(file, (await Bun.file(file).text()).replace(edit.from, edit.to));
}
console.log(JSON.stringify(edit ? { ...built, rebuilt: await build(outdir + "-rebuilt") } : built));
`;

//? One entry is one page's bundle: with several, a shared chunk can run a store before the file a page reaches first.
//? Built in its own process: in this one a macro can resolve `@libs/*` by a tsconfig cached before the fixture wrote its paths.
export const bundleForBrowser = async (root: string, appName: string, entries: string[], options: BundleOptions = {}) =>
  (await evaluate(root, bundleScript(root, appName, entries, options), appName)) as unknown as Bundled & {
    rebuilt?: Bundled;
  };
export const browserGlobals =
  'Object.assign(globalThis, { window: globalThis, location: new URL("http://localhost:4200/") });';
