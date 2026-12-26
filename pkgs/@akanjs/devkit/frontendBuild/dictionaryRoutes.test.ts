import { describe, expect, test } from "bun:test";
import path from "node:path";
import { runtimeFixtureTables } from "../routeAnalysis/runtimeTable.fixture";
import { tempDirs, writeText } from "../test/testHelpers";
import { RouteRuntime } from "../transforms/routeRuntime";
import type { ClientModuleImport } from "./clientBuildTypes";
import { DictionaryAssetBuilder } from "./dictionaryAssetBuilder";
import { DictionaryConstants } from "./dictionaryConstants";
import { type DictionaryPiecesOf, DictionaryRoutes } from "./dictionaryRoutes";
import { RouteHandoffs } from "./routeHandoffs";

const makeRoot = tempDirs("akan-devkit-dict-routes-");

const constantsOf = () => {
  const constants = new DictionaryConstants();
  constants.add(
    "apps/demo/lib/memo/memo.constant.ts",
    `export class MemoStatus extends enumOf("memoStatus", ["draft", "done"] as const) {}
export class MemoInput extends via((field) => ({ status: field(MemoStatus), place: field(Address), author: field(User) })) {}
export class Memo extends via(MemoInput, (field) => ({})) {}
`,
  );
  constants.add(
    "apps/demo/lib/user/user.constant.ts",
    `export class UserRole extends enumOf("userRole", ["admin", "member"] as const) {}
export class UserInput extends via((field) => ({ role: field(UserRole), team: field(Team) })) {}
export class User extends via(UserInput, (field) => ({})) {}
`,
  );
  constants.add(
    "apps/demo/lib/team/team.constant.ts",
    `export class Team extends via((field) => ({ name: field(String) })) {}`,
  );
  constants.add(
    "apps/demo/lib/__scalar/address/address.constant.ts",
    `export class Address extends via((field) => ({ city: field(String) })) {}`,
  );
  constants.add(
    "apps/demo/lib/runnerBot/runnerBot.constant.ts",
    `export class RunnerBot extends via((field) => ({ name: field(String) })) {
  static readonly labelKeyOf = { reviewer: "runnerBot.reviewer", fixer: "task.fixer" } as const;
  static stageKeys = ["project.stage.open", "project.stage.done"] as const satisfies readonly string[];
  static loose = { reviewer: "runnerBot.reviewer" };
  static typed: Record<string, string> = { reviewer: "runnerBot.reviewer" } as const;
  static called = { reviewer: "runnerBot.reviewer", fixer: keyOf("fixer") } as const;
  static computed = { reviewer: "runnerBot.reviewer", [fixer]: "runnerBot.fixer" } as const;
  static spread = [...RunnerBotRole.values, "runnerBot.fixer"] as const;
  static nested = { reviewer: { label: "runnerBot.reviewer" } } as const;
  static get made() { return { reviewer: "runnerBot.reviewer" } as const; }
  held = { reviewer: "runnerBot.reviewer" } as const;
}
`,
  );
  return constants;
};

const workspace = async (files: Record<string, string>) => {
  const root = await makeRoot();
  for (const [rel, text] of Object.entries(files)) await writeText(path.join(root, rel), text);
  const abs = (rel: string) => path.join(root, rel);
  return { root, abs };
};

const reader = (root: string, imports: Record<string, string[]>, piecesOf?: DictionaryPiecesOf): DictionaryRoutes => {
  const importsByModule = new Map<string, ClientModuleImport[]>(
    Object.entries(imports).map(([from, to]) => [
      path.join(root, from),
      to.map((rel) => ({ path: path.join(root, rel), lazy: false })),
    ]),
  );
  return new DictionaryRoutes(root, { importsByModule, constants: constantsOf(), ...(piecesOf ? { piecesOf } : {}) });
};

describe("DictionaryRoutes", () => {
  test("a route shows the framework's own texts even when its client modules name no key", async () => {
    const { root, abs } = await workspace({ "apps/demo/page/Plain.tsx": `export const Plain = () => <div />;` });
    const read = reader(root, {}).read({ entries: [abs("apps/demo/page/Plain.tsx")] });

    expect(read).toEqual({ groups: ["base"], api: false, whole: null, unread: [], shows: false });
  });

  test("a route loading a module's client runtime shows its model, enums, scalars and the models it refers to", async () => {
    const { root, abs } = await workspace({
      "apps/demo/page/Memo.tsx": `export const Page = () => <>{l("memo.modelName")}</>;`,
    });
    const read = reader(root, { "apps/demo/page/Memo.tsx": ["apps/demo/lib/__client/memo.st.ts"] }).read({
      entries: [abs("apps/demo/page/Memo.tsx")],
    });

    expect(read.whole).toBeNull();
    expect(read.groups).toEqual(["address", "base", "memo", "memoStatus", "user", "userRole"]);
  });

  test("a file opened late with its own texts is read apart, unless the route loads it first as well", async () => {
    const { root, abs } = await workspace({
      "apps/demo/page/Home.tsx": `const Late = lazy(() => import("../ui/Late"));\nexport const Page = () => <>{l("home.title")}</>;`,
      "apps/demo/page/Both.tsx": `import { Late } from "../ui/Late";\nexport const Page = () => <Late />;`,
      "apps/demo/ui/Late.tsx": `export const Late = () => <>{l("team.modelName")}</>;`,
      "apps/demo/ui/Later.tsx": `export const Later = ({ name }) => <>{l(name)}</>;`,
    });
    const [home, both, late, later] = ["page/Home.tsx", "page/Both.tsx", "ui/Late.tsx", "ui/Later.tsx"].map((file) =>
      abs(`apps/demo/${file}`),
    ) as [string, string, string, string];
    const importsByModule = new Map<string, ClientModuleImport[]>([
      [home, [{ path: late, lazy: true }]],
      [
        both,
        [
          { path: late, lazy: false },
          { path: late, lazy: true },
        ],
      ],
      [
        late,
        [
          { path: late, lazy: true },
          { path: later, lazy: true },
        ],
      ],
    ]);
    const readerOf = (lateTexts?: Set<string>) =>
      new DictionaryRoutes(root, { importsByModule, constants: constantsOf(), ...(lateTexts ? { lateTexts } : {}) });
    const apart = readerOf(new Set([late, later]));

    const read = apart.read({ entries: [home] });
    expect(read).toMatchObject({ groups: ["base", "home"], whole: null, unread: [], late: [late] });
    expect(apart.read({ entries: [both] }).groups).toContain("team");
    expect(apart.read({ entries: [late] })).toMatchObject({ groups: ["base", "team"], late: [late, later] });
    expect(apart.read({ entries: [later] }).whole?.file).toBe("apps/demo/ui/Later.tsx");
    expect(readerOf().read({ entries: [home] }).whole?.file).toBe("apps/demo/ui/Later.tsx");
  });

  test("a page handing its translator to a piece it opens late still reads its own keys", async () => {
    const { root, abs } = await workspace({
      "apps/demo/page/Home.tsx": `import { Chart } from "../ui/Chart";
export const Page = () => <Chart l={l} title={l("home.title")} />;`,
      "apps/demo/ui/Chart/index.tsx": `export const Chart = lazy(() => import("./Chart"));`,
      "apps/demo/ui/Chart/Chart.tsx": `export const Chart = ({ l, title }) => <p title={title}>{l("team.saved")}</p>;`,
    });
    const [home, index, chart] = ["page/Home.tsx", "ui/Chart/index.tsx", "ui/Chart/Chart.tsx"].map((file) =>
      abs(`apps/demo/${file}`),
    ) as [string, string, string];
    const importsByModule = new Map<string, ClientModuleImport[]>([
      [home, [{ path: index, lazy: false }]],
      [index, [{ path: chart, lazy: true }]],
    ]);
    const constants = constantsOf();
    const readHome = (options: { lateTexts?: Set<string> }) =>
      new DictionaryRoutes(root, { importsByModule, constants, ...options }).read({ entries: [home] });

    expect(readHome({})).toMatchObject({ whole: null, groups: ["base", "home", "team"] });
    expect(readHome({ lateTexts: new Set([chart]) })).toMatchObject({ whole: null, groups: ["base", "home"] });
  });

  test("a file opened late shows no text where none of its files can, whatever modules its strings are spelled as", async () => {
    const watch = `import { places } from "../common/places";
export const Watch = () => { document.createElement("a"); return places.home; };`;
    const places = `export const places = { home: "team", user: "/user", kept: "user.lastPlace" };`;
    const { root, abs } = await workspace({
      "apps/demo/ui/Watch.tsx": watch,
      "apps/demo/common/places.ts": places,
      "apps/demo/ui/Named.tsx": `import { places } from "../common/places";\nexport const Named = () => <Badge refName={places.home} />;`,
      "apps/demo/ui/Told.tsx": `import { places } from "../common/places";\nexport const told = () => msg.success("team.saved", places);`,
      "apps/demo/ui/Failed.tsx": `export const keys = { busy: "team.error.busy" };`,
      "apps/demo/ui/Loads.tsx": `export const loads = () => places;`,
    });
    const imports = {
      "apps/demo/ui/Watch.tsx": ["apps/demo/common/places.ts"],
      "apps/demo/ui/Named.tsx": ["apps/demo/common/places.ts"],
      "apps/demo/ui/Told.tsx": ["apps/demo/common/places.ts"],
      "apps/demo/ui/Loads.tsx": ["apps/demo/lib/__client/memo.st.ts"],
    };
    const showsOf = (file: string) => reader(root, imports).read({ entries: [abs(`apps/demo/ui/${file}.tsx`)] }).shows;

    expect(["Watch", "Named", "Told", "Failed", "Loads"].map(showsOf)).toEqual([false, true, true, true, true]);
  });

  test("a route naming an enum's class shows that enum's texts, through the files its entry imports", async () => {
    const { root, abs } = await workspace({
      "apps/demo/page/Status.tsx": `export const Page = () => <Badge />;`,
      "apps/demo/ui/Badge.tsx": `export const Badge = () => <Select options={MemoStatus.values} label={l("shared.status")} />;`,
    });
    const read = reader(root, { "apps/demo/page/Status.tsx": ["apps/demo/ui/Badge.tsx"] }).read({
      entries: [abs("apps/demo/page/Status.tsx")],
    });

    expect(read.groups).toEqual(expect.arrayContaining(["base", "memoStatus", "shared"]));
    expect(read.groups).not.toContain("memo");
  });

  test("a route with a key the build cannot follow loads every module's texts, naming the file and line", async () => {
    const { root, abs } = await workspace({
      "apps/demo/page/Any.tsx": `export const Page = () => <Label name="memo" />;`,
      "apps/demo/ui/Label.tsx": [
        `export const Label = ({ name }: { name: string }) => {`,
        `  const { l } = usePage();`,
        `  return <>{l(name)}</>;`,
        `};`,
      ].join("\n"),
    });
    const read = reader(root, { "apps/demo/page/Any.tsx": ["apps/demo/ui/Label.tsx"] }).read({
      entries: [abs("apps/demo/page/Any.tsx")],
    });

    expect(read.groups).toEqual(expect.arrayContaining(["*", "*#desc", "*#error"]));
    expect(read.whole).toEqual({
      file: "apps/demo/ui/Label.tsx",
      line: 3,
      why: "name is a parameter or prop whose type names no key",
    });
    expect(read.whole && DictionaryRoutes.pinned(read.whole)).toBe(
      "apps/demo/ui/Label.tsx:3 name is a parameter or prop whose type names no key",
    );
  });

  test("names every key of the route the build cannot follow, so all are mended before the next build", async () => {
    const { root, abs } = await workspace({
      "apps/demo/ui/Label.tsx": [
        `export const Label = ({ name, hint }: { name: string; hint: string }) => {`,
        `  const { l } = usePage();`,
        `  return <>{l(name)}{l(hint)}</>;`,
        `};`,
      ].join("\n"),
      "apps/demo/ui/Note.tsx": `export const Note = ({ text }: { text: string }) => <>{usePage().l(text)}</>;`,
    });
    const read = reader(root, { "apps/demo/ui/Label.tsx": ["apps/demo/ui/Note.tsx"] }).read({
      entries: [abs("apps/demo/ui/Label.tsx")],
    });

    const because = (name: string) => `${name} is a parameter or prop whose type names no key`;
    expect(read.unread.map(DictionaryRoutes.pinned)).toEqual([
      `apps/demo/ui/Label.tsx:3 ${because("name")}`,
      `apps/demo/ui/Label.tsx:3 ${because("hint")}`,
      `apps/demo/ui/Note.tsx:1 ${because("text")}`,
    ]);
    expect(read.whole).toEqual(read.unread[0] ?? null);
  });

  test("a route whose file hands `l` to another file's function shows the keys read there", async () => {
    const { root, abs } = await workspace({
      "apps/demo/page/Bill.tsx": `import { Live, titleOf } from "../ui";
export const Page = ({ app }: PageProps) => { const { l } = usePage(); return <>{titleOf(l, app)}{Live.hintOf(l)}</>; };`,
      "apps/demo/ui/index.ts": `export * from "./title";\nexport { Live } from "./Live";`,
      "apps/demo/ui/Live.tsx": `import { hintOf } from "./title";\nexport const Live = { hintOf };`,
      "apps/demo/ui/title.ts": `export const titleOf = (l: Translate, app: App) => l(\`bill.\${app.kind}\`);
export const hintOf = (l: Translate) => l("refund.hint");`,
      "apps/demo/ui/other.ts": `export const titleOf = (t: Translate) => t(data.key);`,
    });
    const barrel = ["apps/demo/ui/Live.tsx", "apps/demo/ui/title.ts"];
    const imports = {
      "apps/demo/page/Bill.tsx": ["apps/demo/ui/index.ts"],
      "apps/demo/ui/index.ts": barrel,
      "apps/demo/ui/Live.tsx": ["apps/demo/ui/title.ts"],
      "apps/demo/ui/title.ts": ["apps/demo/ui/other.ts"],
    };
    const entries = [abs("apps/demo/page/Bill.tsx")];
    const read = reader(root, imports).read({ entries });

    expect(read.whole).toBeNull();
    expect(read.groups).toEqual(["base", "bill", "refund"]);

    const shadowed = { ...imports, "apps/demo/ui/index.ts": ["apps/demo/ui/Live.tsx", "apps/demo/ui/other.ts"] };
    expect(reader(root, shadowed).read({ entries }).whole).toEqual({
      file: "apps/demo/page/Bill.tsx",
      line: 2,
      why: "l is handed to titleOf, and no file it imports exports titleOf with a parameter named `l` there",
    });
  });

  test("a route showing an error of any module loads the errors of its own modules, not every text", async () => {
    const { root, abs } = await workspace({
      "apps/demo/page/Any.tsx": `export const Page = ({ error }: { error: \`\${string}.error.\${string}\` }) => {
  const { l } = usePage();
  return <>{l("memo.title")}{l._(error)}</>;
};`,
    });
    const read = reader(root, {}).read({ entries: [abs("apps/demo/page/Any.tsx")] });

    expect(read).toMatchObject({ groups: ["base", "base#error", "memo", "memo#error"], whole: null, unread: [] });
  });

  test("a route loading every module's client runtime loads every module's labels, unless the build tells it which", async () => {
    const files = {
      "apps/demo/page/Memo.tsx": `export const Page = () => <>{st.use.memo()}</>;`,
      "apps/demo/lib/memo/memo.store.ts": `export class MemoStore { label = "memo.title"; }`,
    };
    const { root, abs } = await workspace(files);
    const imports = { "apps/demo/page/Memo.tsx": ["apps/demo/lib/st.ts"] };
    const entries = [abs("apps/demo/page/Memo.tsx")];

    expect(reader(root, imports).read({ entries }).whole).toEqual({
      file: "apps/demo/lib/st.ts",
      why: "loads every module's client runtime",
    });
    const piecesOf: DictionaryPiecesOf = () => ({ perModule: true, pieces: ["apps/demo/lib/__client/memo.st"] });
    const read = reader(root, imports, piecesOf).read({ entries });
    expect(read.whole).toBeNull();
    expect(read.groups).toEqual(["address", "base", "memo", "memoStatus", "user", "userRole"]);
    const everyModule: DictionaryPiecesOf = () => ({ perModule: false, pieces: [] });
    expect(reader(root, imports, everyModule).read({ entries }).whole?.why).toBe("needs every module's client runtime");
  });

  test("the errors and descriptions a route shows are read past a module loading every client runtime", async () => {
    const { root, abs } = await workspace({
      "apps/demo/page/Memo.tsx": `export const Page = () => <>{st.use.memo()}{l("memo.status.desc")}</>;`,
      "apps/demo/lib/memo/memo.store.ts": `export class MemoStore { fail() { this.set({ note: "user.error.gone" }); } }`,
    });
    const imports = {
      "apps/demo/page/Memo.tsx": ["apps/demo/lib/st.ts"],
      "apps/demo/lib/st.ts": ["apps/demo/lib/memo/memo.store.ts"],
    };
    const read = reader(root, imports).read({ entries: [abs("apps/demo/page/Memo.tsx")] });

    expect(read.groups).toEqual(expect.arrayContaining(["*", "memo#desc", "user#error"]));
    expect(read.groups).not.toContain("*#desc");
    expect(read.groups).not.toContain("*#error");
  });

  test("a key read from data loads the descriptions some code of the app passes along as a key", async () => {
    const { root, abs } = await workspace({
      "apps/demo/page/Any.tsx": `export const Page = ({ note }: { note: string }) => { const { l } = usePage(); return l(note); };`,
      "apps/demo/lib/memo/memo.service.ts": `export const noteOf = () => ({ key: "memo.status.desc" });`,
      "apps/demo/lib/user/User.Unit.tsx": `export const Unit = () => { const { l } = usePage(); return l("user.role.desc"); };`,
    });
    const routes = await DictionaryRoutes.forApp(root, "apps/demo", { importsByModule: new Map() }, null);
    const { groups, whole } = routes.read({ entries: [abs("apps/demo/page/Any.tsx")] });

    expect(whole?.why).toBe("note is a parameter or prop whose type names no key");
    expect(groups).toEqual(expect.arrayContaining(["*", "*#error", "memo#desc"]));
    expect(groups).not.toContain("*#desc");
    expect(groups).not.toContain("user#desc");
  });

  test("an adapter's error keys reach the browser as a failed call, not as a route's texts", async () => {
    const adapter = `export const failure = { key: "memo.error.notSent" };`;
    const { root, abs } = await workspace({
      "apps/demo/page/Client.tsx": `export const Client = () => null;`,
      "apps/demo/srvkit/mailer.ts": adapter,
      "apps/demo/common/failure.ts": adapter,
    });
    const groupsWith = (file: string) =>
      reader(root, {}).read({ entries: [abs("apps/demo/page/Client.tsx")], serverModules: [abs(file)] }).groups;

    expect(groupsWith("apps/demo/srvkit/mailer.ts")).toEqual(["base"]);
    expect(groupsWith("apps/demo/common/failure.ts")).toEqual(["base", "memo#error"]);
  });

  test("a constant class's static method gives the keys it returns only when every return is one", () => {
    const constants = new DictionaryConstants();
    const methods = `
  static refusalKeyOf(error: string) { if (error.includes("full")) return "invite.full"; return error ? "team.gone" : null; }
  static nestedKeyOf(list: string[]) { list.map((one) => { return one; }); return "invite.full"; }
  static builtKeyOf(error: string) { return error || "invite.full"; }
  static async waitedKeyOf() { return "invite.full"; }`;
    constants.add("apps/demo/lib/invite/invite.constant.ts", `export class Invite extends via(Base) {${methods}\n}`);
    expect(constants.staticKeysOf("Invite", "refusalKeyOf()")).toEqual(["invite.full", "team.gone"]);
    expect(constants.staticKeysOf("Invite", "nestedKeyOf()")).toEqual(["invite.full"]);
    for (const member of ["builtKeyOf()", "waitedKeyOf()", "refusalKeyOf", "missing()"])
      expect(constants.staticKeysOf("Invite", member), member).toBeNull();

    constants.add("libs/shared/lib/invite/invite.constant.ts", `export class Invite extends via(Input) {}`);
    expect(constants.staticKeysOf("Invite", "refusalKeyOf()")).toEqual(["invite.full", "team.gone"]);
    constants.add("libs/shared/lib/other/other.constant.ts", `export class Other { static refusalKeyOf() {} }`);
    expect(constants.staticKeysOf("Invite", "refusalKeyOf()")).toBeNull();
  });

  test("a server module handing a client component a model's name adds that group, and a framework surface showing any module loads the whole dictionary", async () => {
    const { root, abs } = await workspace({
      "apps/demo/page/Client.tsx": `export const Client = () => null;`,
      "apps/demo/page/Server.tsx": `export const Page = () => <Load.View modelName="team" />;`,
      "apps/demo/page/Explorer.tsx": `import { Signal } from "akanjs/ui";\nexport const Page = () => <Signal.Doc />;`,
    });
    const routes = reader(root, {});
    const entries = [abs("apps/demo/page/Client.tsx")];

    expect(routes.read({ entries, serverModules: [abs("apps/demo/page/Server.tsx")] }).groups).toEqual([
      "base",
      "team",
    ]);
    expect(routes.read({ entries, serverModules: [abs("apps/demo/page/Explorer.tsx")] }).whole).toEqual({
      file: "apps/demo/page/Explorer.tsx",
      why: "Signal from akanjs/ui shows the texts of any module its data names",
    });
  });

  test("a constant class's static table gives its written keys only when every entry is one", () => {
    const constants = constantsOf();
    expect(constants.staticKeysOf("RunnerBot", "labelKeyOf")).toEqual(["runnerBot.reviewer", "task.fixer"]);
    expect(constants.staticKeysOf("RunnerBot", "stageKeys")).toEqual(["project.stage.open", "project.stage.done"]);
    for (const member of ["loose", "typed", "called", "computed", "spread", "nested", "made", "held", "missing"])
      expect(constants.staticKeysOf("RunnerBot", member), member).toBeNull();
    expect(constants.staticKeysOf("Missing", "labelKeyOf")).toBeNull();

    constants.add(
      "libs/shared/lib/runnerBot/runnerBot.constant.ts",
      `export class RunnerBot {
  static readonly labelKeyOf = { planner: "runnerBot.planner", fixer: "task.fixer" } as const;
  static stageKeys = load();
}
`,
    );
    expect(constants.staticKeysOf("RunnerBot", "labelKeyOf")).toEqual([
      "runnerBot.reviewer",
      "task.fixer",
      "runnerBot.planner",
    ]);
    expect(constants.staticKeysOf("RunnerBot", "stageKeys")).toBeNull();

    constants.add("libs/util/lib/runnerBot/runnerBot.constant.ts", `export class RunnerBot extends BaseBot {}`);
    expect(constants.staticKeysOf("RunnerBot", "labelKeyOf")).toBeNull();
  });

  test("a route picking a key from a constant class's static table shows the groups its keys name", async () => {
    const page = (table: string) =>
      [
        `import { cnst } from "@apps/demo/client";`,
        `export const Page = ({ role }: { role: string }) => <>{l(cnst.RunnerBot.${table}[role])}</>;`,
      ].join("\n");
    const { root, abs } = await workspace({
      "apps/demo/page/Bots.tsx": page("labelKeyOf"),
      "apps/demo/page/Loose.tsx": page("loose"),
    });
    const routes = reader(root, {});

    const read = routes.read({ entries: [abs("apps/demo/page/Bots.tsx")] });
    expect(read.whole).toBeNull();
    expect(read.groups).toEqual(["base", "runnerBot", "task"]);
    expect(routes.read({ entries: [abs("apps/demo/page/Loose.tsx")] }).whole).toEqual({
      file: "apps/demo/page/Loose.tsx",
      line: 2,
      why: "cnst.RunnerBot.loose[role] is read from data at run time",
    });
  });

  test("a route naming an API description key says so, for the API description file", async () => {
    const { root, abs } = await workspace({
      "apps/demo/page/Api.tsx": `export const Page = () => <>{l("memo.signal.getMemo.desc")}</>;`,
    });
    const read = reader(root, {}).read({ entries: [abs("apps/demo/page/Api.tsx")] });

    expect(read.api).toBe(true);
    expect(read.groups).toEqual([DictionaryAssetBuilder.apiGroup, "base", "memo"]);
  });

  test("a development route counts the model references its server modules hand over, not every one the root layout imports", async () => {
    const { root, abs } = await workspace({
      "apps/demo/page/Notes.tsx": `import { fetch } from "@apps/demo/client";\nexport const Page = (id: string) => fetch.viewNote(id);\n`,
      "apps/demo/ui/Plain.tsx": `"use client";\nexport const Plain = () => null;\n`,
    });
    const { demo } = await runtimeFixtureTables();
    const referenceOf = (model: string) => abs(`apps/demo/lib/__client/${model}.ref.ts`);
    const handoffs = new RouteHandoffs(
      root,
      new RouteRuntime(root, demo, new Set()),
      new Map(["memo", "note"].map((model) => [model, referenceOf(model)])),
    );
    const discovered = [abs("apps/demo/ui/Plain.tsx"), referenceOf("memo"), referenceOf("note")];
    const serverModules = [abs("apps/demo/page/Notes.tsx")];

    const entries = await DictionaryRoutes.handedEntries(discovered, serverModules, handoffs);
    expect(entries).toEqual([abs("apps/demo/ui/Plain.tsx"), referenceOf("note")]);
    expect(reader(root, {}).read({ entries }).groups).toEqual(["base", "note"]);
    expect(await DictionaryRoutes.handedEntries(discovered, serverModules, null)).toEqual(discovered);
  });
});
