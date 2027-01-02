import { describe, expect, test } from "bun:test";
import path from "node:path";
import { createTempApp, tempRoots, writeTempLib, writeText } from "../test/testHelpers";
import { LibraryModules } from "./libraryModules";
import { type ExtendedGuards, ModuleExtension } from "./moduleExtension";

const track = tempRoots();
const closed: ExtendedGuards = {
  entries: [
    ["root", "None"],
    ["get", "None"],
    ["cru", "None"],
  ],
  imports: { "akanjs/signal": ["None"] },
};

const extensionOf = async (signal: string, store = "") => {
  const { root, app } = track(await createTempApp());
  await writeTempLib(root, "market", { "lib/seller/seller.signal.ts": signal, "lib/seller/seller.store.ts": store });
  return await ModuleExtension.read(app, "seller", ["market"]);
};

const appUsing = async (...libs: string[]) => {
  const { root, app, workspace } = track(await createTempApp());
  const uses = libs.map((lib) => `export * from "@libs/${lib}";\n`).join("");
  await writeText(path.join(root, "apps/demo/common/uses.ts"), uses);
  return { root, app, workspace };
};

describe("ModuleExtension", () => {
  test("takes over the guards of the library's slice, with the imports they need under the names they have there", async () => {
    const { guards, closedFor } = await extensionOf(`import { Admin as AdminGuard, Me, type Self } from "../../srvkit";
import { Member } from "@libs/shared/srvkit";
import { endpoint, None, Public, slice } from "akanjs/signal";
import * as srv from "../srv";

export class SellerSlice extends slice(
  srv.seller,
  // why this library says so
  {
    guards: {
      root: AdminGuard, // and here
      get: Public,
      cru: None,
      update: [
        AdminGuard,
        Member.of({ role: "owner" }),
      ],
      remove: false,
    },
    mcp: { cru: false },
  },
  (init) => ({ inPublic: init({ guards: [Me] }) }),
) {}
`);

    expect(closedFor).toBeNull();
    expect(guards).toEqual({
      entries: [
        ["root", "AdminGuard"],
        ["get", "Public"],
        ["cru", "None"],
        ["update", '[AdminGuard, Member.of({ role: "owner" })]'],
        ["remove", "false"],
      ],
      imports: {
        "@libs/market/srvkit": ["Admin as AdminGuard"],
        "@libs/shared/srvkit": ["Member"],
        "akanjs/signal": ["Public", "None"],
      },
    });
  });

  test.each([
    ["declared in the signal file", "class Mine {}", "{ guards: { root: Mine, get: Mine, cru: Mine } }"],
    ["of a file an app cannot reach", 'import { Mine } from "./mine";', "{ guards: { root: Mine, get: Mine } }"],
    ["of a package the library installed", 'import { Mine } from "guards";', "{ guards: { root: Mine, get: Mine } }"],
    ["held in a constant", "const guards = {};", "{ guards }"],
    ["spread from a constant", "const own = {};", "{ guards: { ...own } }"],
    ["in an option held elsewhere", "const option = {};", "option"],
  ])("closes every one where the library's guards are %s", async (_, declared, option) => {
    const { guards, closedFor } = await extensionOf(
      `import { slice } from "akanjs/signal";\n${declared}\nexport class SellerSlice extends slice(srv.seller, ${option}, () => ({})) {}\n`,
    );

    expect([guards, closedFor]).toEqual([closed, "market"]);
  });

  test("names the states that hold a model of the library's class, which the app declares again with its own", async () => {
    const { states } = await extensionOf(
      "",
      `export class SellerStore extends store(sig.seller, () => ({
  self: new cnst.Seller(),
  draft: new cnst.Seller({ name: "" }),
  other: new cnst.shared.User(),
  tab: "home",
})) {}
`,
    );

    expect(states).toEqual(["self"]);
  });
});

describe("LibraryModules", () => {
  const model = (name: string) => ({ [`lib/${name}/${name}.constant.ts`]: "export {};\n" });

  test("finds the library a file of the app began to use after the last sync, and the libraries behind it", async () => {
    const { root, app } = await appUsing("market");
    await writeText(path.join(root, "apps/demo/akan.app.json"), JSON.stringify({ libDeps: [] }));
    await writeTempLib(root, "base", model("member"));
    await writeTempLib(root, "market", { ...model("seller"), "common/uses.ts": 'export * from "@libs/base";\n' });
    await writeTempLib(root, "unused", model("ticket"));

    const libraries = await LibraryModules.of(app);

    expect(libraries.libs).toEqual(["base", "market"]);
    expect(["member", "seller", "ticket", "Seller"].map((name) => libraries.extendedBy(name))).toEqual([
      ["base"],
      ["market"],
      [],
      [],
    ]);
    expect(await LibraryModules.unusedHolderOf(app, "ticket", libraries.libs)).toBe("unused");
    expect(await LibraryModules.unusedHolderOf(app, "seller", libraries.libs)).toBeNull();
  });

  test("lets a module extend two models of one name only where the later library builds on the first", async () => {
    const { root, app } = await appUsing("market", "base", "other");
    await writeTempLib(root, "base", model("member"));
    await writeTempLib(root, "market", { ...model("member"), "common/uses.ts": 'export * from "@libs/base";\n' });
    await writeTempLib(root, "other");
    const related = await LibraryModules.of(app);
    expect(related.extendedBy("member")).toEqual(["base", "market"]);
    expect(related.takenBy("module", "member").get("member")).toBeUndefined();

    await writeTempLib(root, "other", model("member"));
    expect((await LibraryModules.of(app)).takenBy("module", "member").get("member")).toBe(
      "both libs/base/lib/member and libs/other/lib/member, and no app can use two models of one name unless one extends the other. Have one of them extend the other, or rename it in its library",
    );
  });
});
