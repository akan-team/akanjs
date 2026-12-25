import { describe, expect, test } from "bun:test";
import path from "node:path";
import { writeText } from "../test/testHelpers";
import {
  browserGlobals,
  bundleForBrowser,
  evaluate,
  shopFilesOf,
  stockFiles,
  writeWorkspace,
} from "./clientRuntime.fixture";

const redeclaringLibStore = `import { store } from "akanjs/store";

import { sig } from "../useClient";

export class ItemStore extends store(sig.item, () => ({ itemCount: 1, tally: 0, winner: "" })) {
  static side = "lib";
  markWinner() {
    this.set({ winner: "lib" });
  }
}
`;
const redeclaringAppStore = `import { store } from "akanjs/store";

import { item } from "../__lib/lib.store";
import { sig } from "../useClient";

export class ItemStore extends store(sig.item, () => ({ itemCount: 10, noteDraft: "" }), ...item.stores) {
  static side = "app";
  markWinner() {
    this.set({ winner: "app" });
  }
  setTally(tally: number) {
    this.set({ tally: tally * 2 });
  }
}
`;
const redeclaredScript = (files: string[], { browser = false } = {}) => `
${browser ? browserGlobals : ""}
${files.map((file) => `await import("./${file}");`).join("\n")}
const { instance: st, store } = globalThis[Symbol.for("akanjs.store.registry")];
const itemCount = st.get().itemCount;
await st.do.markWinner();
await st.do.setTally(3);
console.log(JSON.stringify({
  default: itemCount,
  action: st.get().winner,
  setter: st.get().tally,
  generatedSetter: st.generatedSetters.has("setTally"),
  registered: store.get("item").side,
}));
`;
const keptValueScript = (pieces: string, wholes: string, itemCount: number) => `
${browserGlobals}
await import("./${pieces}");
const st = globalThis[Symbol.for("akanjs.store.registry")].instance;
await st.do.setItemCount(${itemCount});
await st.do.setNoteDraft("typed");
await st.do.setTally(4);
await import("./${wholes}");
const { itemCount, noteDraft, tally } = st.get();
console.log(JSON.stringify({ itemCount, noteDraft, tally }));
`;
const pickingLibStore = `import { store } from "akanjs/store";

import { fetch, sig } from "../useClient";

export class ItemStore extends store(sig.item, () => ({ itemCount: 1, picked: "" })) {
  pick(name: string) {
    this.set({ picked: typeof (fetch as unknown as Record<string, unknown>)[name] });
  }
}
`;
const pickedScript = (files: string[], { browser = false } = {}) => `
${browser ? browserGlobals : ""}
${files.map((file) => `await import("./${file}");`).join("\n")}
const st = globalThis[Symbol.for("akanjs.store.registry")].instance;
await st.do.pick("pingAt");
console.log(JSON.stringify({ picked: st.get().picked, otherStore: typeof st.do.pickLabel, own: typeof st.do.setTally }));
`;
const writeRedeclaringWorkspace = (app: string, lib: string, libStore = redeclaringLibStore) =>
  writeWorkspace({
    app,
    lib,
    libFiles: {
      ...stockFiles,
      "lib/item/item.store.ts": libStore,
      "ui/Picker.tsx": `import { st } from "@libs/${lib}/client";
export const Picker = (name: string) => (st.do as unknown as Record<string, () => void>)[name]?.();
`,
    },
    appFiles: {
      ...shopFilesOf(lib),
      "lib/item/item.store.ts": redeclaringAppStore,
      "ui/Count.tsx": `import { st } from "@apps/${app}/client";\nexport const Count = () => st.use.itemCount();\n`,
      "ui/Field.tsx": 'import "../../../node_modules/akanjs/ui/modelRuntime";\nexport const Field = () => null;\n',
    },
  });
//? Written outside the app and the lib, where the build reads no import: only the files an entry loads are rewritten.
const writeLoadOrder = async (root: string, name: string, pieces: string[]) => {
  await writeText(path.join(root, `orders/${name}.ts`), pieces.map((piece) => `import "@${piece}";\n`).join(""));
  return `orders/${name}.ts`;
};

describe("an app store that redeclares what the lib store it extends declares", () => {
  const wholeAnswer = { default: 1, action: "app", setter: 6, generatedSetter: true, registered: "app" };

  test("answers under every load order of its pieces, each built as a page loads them, what the whole runtime answers: the lib's default, its own action and its own declared setter", async () => {
    const [app, lib] = ["grocer", "silo"];
    const temp = await writeRedeclaringWorkspace(app, lib);
    const { root } = temp;
    const [appPiece, libPiece] = [`apps/${app}/lib/__client/item.st`, `libs/${lib}/lib/__client/item.st`];
    const [appWhole, libWhole] = [`apps/${app}/lib/__client/_st`, `libs/${lib}/lib/__client/_st`];
    const libStore = `libs/${lib}/lib/st`;
    const orders = [[libPiece, appPiece], [appPiece, libPiece], [appPiece, libWhole, appWhole], [libStore], [appWhole]];

    expect(await evaluate(root, redeclaredScript([`apps/${app}/lib/st.ts`]), app)).toEqual(wholeAnswer);
    for (const [index, order] of orders.entries()) {
      const { pages } = await bundleForBrowser(temp.root, app, [await writeLoadOrder(root, `order${index}`, order)]);
      const answer = await evaluate(root, redeclaredScript(pages, { browser: true }), app);
      expect({ order, answer }).toEqual({ order, answer: wholeAnswer });
    }
  }, 240_000);

  test("answers in a page's own bundle what the whole runtime answers, whether the page first reaches a lib file picking its action at run time, a framework component reaching models by name, or the store's own name", async () => {
    const [app, lib] = ["florist", "cellar"];
    const temp = await writeRedeclaringWorkspace(app, lib);
    for (const page of [`libs/${lib}/ui/Picker.tsx`, `apps/${app}/ui/Field.tsx`, `apps/${app}/ui/Count.tsx`]) {
      const { pages } = await bundleForBrowser(temp.root, app, [page]);
      const answer = await evaluate(temp.root, redeclaredScript(pages, { browser: true }), app);
      expect({ page, answer }).toEqual({ page, answer: wholeAnswer });
    }
  }, 240_000);

  test("loads every model's runtime with a lib store that picks an endpoint at run time, in each page whose client code names that store or the app store extending it", async () => {
    const [app, lib] = ["tailor", "attic"];
    const temp = await writeRedeclaringWorkspace(app, lib, pickingLibStore);
    const { root } = temp;
    const whole = await evaluate(root, pickedScript([`apps/${app}/lib/st.ts`]), app);
    expect(whole).toEqual({ picked: "function", otherStore: "function", own: "function" });
    for (const page of [`apps/${app}/ui/Count.tsx`, `libs/${lib}/ui/Picker.tsx`, `apps/${app}/ui/Field.tsx`]) {
      const { pages } = await bundleForBrowser(temp.root, app, [page]);
      const answer = await evaluate(root, pickedScript(pages, { browser: true }), app);
      expect({ page, answer }).toEqual({ page, answer: whole });
    }
  }, 240_000);

  test("keeps a value set by hand when the whole runtime loads after its pieces, whichever declared default the value equals", async () => {
    const [app, lib] = ["baker", "larder"];
    const temp = await writeRedeclaringWorkspace(app, lib);
    const { root } = temp;
    const { pages } = await bundleForBrowser(temp.root, app, [
      await writeLoadOrder(root, "pieces", [`libs/${lib}/lib/__client/item.st`, `apps/${app}/lib/__client/item.st`]),
      await writeLoadOrder(root, "wholes", [`libs/${lib}/lib/__client/_st`, `apps/${app}/lib/__client/_st`]),
    ]);
    const [pieces, wholes] = ["pieces", "wholes"].map((name) => `${pages.find((page) => page.endsWith(`${name}.js`))}`);
    for (const itemCount of [1, 10, 5])
      expect(await evaluate(root, keptValueScript(pieces, wholes, itemCount), app)).toEqual({
        itemCount,
        noteDraft: "typed",
        tally: 8,
      });
  }, 120_000);
});
