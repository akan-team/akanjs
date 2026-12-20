import { describe, expect, test } from "bun:test";
import path from "node:path";
import { tempDirs, writeText } from "../test/testHelpers";
import { CsrRouteDeclarationReader } from "./csrRouteDeclaration";

const makeTempRoot = tempDirs("akan-csr-declaration-");
const imports = 'import { layout, page, rootLayout } from "akanjs/client";\nimport { Int } from "akanjs/base";\n';
const readPage = (body: string) => CsrRouteDeclarationReader.read(`${imports}${body}`, "page/_index.tsx", "page");
const readLayout = (body: string) => CsrRouteDeclarationReader.read(`${imports}${body}`, "page/_layout.tsx", "layout");

describe("CsrRouteDeclarationReader", () => {
  test("reads a page's literal config, guard and loading in one key order whatever the chain's", () => {
    const declaration = readPage(
      [
        "export default page()",
        "  .loading(() => <p>…</p>, { atPress: { delayMs: 200 } })",
        "  .guard(async ({ lang }) => { await check(lang); })",
        '  .config({ transition: "stack", cache: false, topInset: 48 })',
        '  .head({ title: "x" })',
        "  .render(async () => <main />);",
      ].join("\n"),
    );

    expect(JSON.stringify(declaration)).toBe(
      '{"args":[],"pageConfig":{"transition":"stack","cache":false,"topInset":48},"hasGuard":true,"hasLoading":true}',
    );
  });

  test("lists the params and searches a chain declares, in chain order", () => {
    const declaration = readPage(
      [
        "export default page()",
        '  .search("tab", String)',
        '  .param("projectId", String)',
        '  .app("showProject", "Show the project.", ({ projectId }) => <p>{projectId}</p>)',
        '  .search("pages", [Int], { desc: "The pages." })',
        '  .prompt("project", "Open the project.")',
        "  .render(({ projectId }) => <main>{projectId}</main>);",
      ].join("\n"),
    );

    expect(declaration).toEqual({
      args: [
        { kind: "search", name: "tab" },
        { kind: "param", name: "projectId" },
        { kind: "search", name: "pages" },
      ],
    });
  });

  test("lists a breakpoint a chain declares among its args, and reads none off a name that is no literal", () => {
    const declaration = readPage(
      [
        "export default page()",
        '  .search("channel", String)',
        '  .breakpoint("md")',
        "  .render(({ channel, md }) => <main>{md ? channel : null}</main>);",
      ].join("\n"),
    );
    expect(declaration).toEqual({
      args: [
        { kind: "search", name: "channel" },
        { kind: "breakpoint", name: "md" },
      ],
    });
    expect(readPage("export default page().breakpoint(wide).render(() => null);")).toBeNull();
  });

  test("reads a layout's notFound and error, whatever they are handed", () => {
    const declaration = readLayout(
      [
        "export default layout()",
        '  .param("orgId", String)',
        "  .notFound(Missing)",
        "  .error(({ error }) => <p>{String(error)}</p>)",
        "  .loading(({ children }) => children)",
        "  .render(({ children }) => children);",
      ].join("\n"),
    );

    expect(declaration).toEqual({
      args: [{ kind: "param", name: "orgId" }],
      hasLoading: true,
      hasNotFound: true,
      hasError: true,
    });
  });

  test("reads nested object literals, negative numbers and quoted keys, through as, satisfies and parentheses", () => {
    const declaration = readPage(
      [
        "export default page()",
        "  .config({",
        "    topInset: { base: 48, md: 0 },",
        "    bottomInset: -8,",
        '    safeArea: ({ top: true, android: "edge-to-edge" as const }),',
        '    "gesture": false,',
        "  } as const satisfies PageConfig)",
        "  .render(() => null);",
      ].join("\n"),
    );

    expect(declaration?.pageConfig).toEqual({
      topInset: { base: 48, md: 0 },
      bottomInset: -8,
      safeArea: { top: true, android: "edge-to-edge" },
      gesture: false,
    });
  });

  test("keeps an empty config, which the module carries as a pageConfig of no keys", () => {
    expect(readPage("export default page().config({}).render(() => null);")).toEqual({ args: [], pageConfig: {} });
    expect(readPage("export default page().render(() => null);")).toEqual({ args: [] });
  });

  test("leaves a config that is not a literal through and through to the module", () => {
    for (const config of [
      "shared",
      "{ ...shared }",
      "{ topInset }",
      "{ topInset: inset }",
      "{ topInset: undefined }",
      "{ stackOn: null }",
      "{ [key]: true }",
      "{ 1: true }",
      // eslint-disable-next-line eslint/no-template-curly-in-string -- the route source under test holds the template literal
      "{ stackOn: `/org/${id}` }",
      "{ stackOn: `/org` }",
      "{ topInset: { base: inset } }",
      "{ topInset: 1 + 1 }",
      "{ topInset: -inset }",
      "{ topInset: 1e999 }",
      "{ cache: !0 }",
      "{ get cache() { return false; } }",
      '{ "__proto__": { cache: false } }',
      "",
      "{}, {}",
    ])
      expect([config, readPage(`export default page().config(${config}).render(() => null);`)]).toEqual([config, null]);
  });

  test("leaves a default export that is not an inline page() or layout() chain to the module", () => {
    for (const body of [
      "export default function Page() { return null; }",
      "export default function Page() { return null; }\nexport const pageConfig = { cache: false };",
      "const route = page().render(() => null);\nexport default route;",
      "const route = page().render(() => null);\nexport { route as default };",
      "export default flag ? page().render(() => null) : page().config({ cache: false }).render(() => null);",
      "export default wrap(page().render(() => null));",
      'export default page()["render"](() => null);',
      "export default layout().render(() => null);",
      "export default rootLayout().render(() => null);",
    ])
      expect([body, readPage(body)]).toEqual([body, null]);
    expect(readLayout("export default rootLayout().theme('dark').render(({ children }) => children);")).toBeNull();
    expect(readLayout("export default page().render(() => null);")).toBeNull();
  });

  test("leaves a chain beside a named export, or built by a page() the file does not import, to the module", () => {
    const chain = "export default page().config({ cache: false }).render(() => null);";

    expect(readPage(`${chain}\nexport const head = <title>x</title>;`)).toBeNull();
    expect(readPage(`${chain}\nexport { guard } from "./guard";`)).toBeNull();
    expect(readPage(`${chain}\nexport * from "./more";`)).toBeNull();
    expect(readPage(`${chain}\nexport function generateHead() { return null; }`)).toBeNull();
    expect(readPage(`${chain}\nexport type { Props } from "./props";\nexport interface Own {}`)).not.toBeNull();
    expect(
      CsrRouteDeclarationReader.read(`const page = () => legacy;\n${chain}`, "page/_index.tsx", "page"),
    ).toBeNull();
    expect(
      CsrRouteDeclarationReader.read(`import { layout as page } from "akanjs/client";\n${chain}`, "p.tsx", "page"),
    ).toBeNull();
  });

  test("leaves a chain whose stages do not settle the declaration to the module", () => {
    for (const stages of [
      "",
      ".render(() => null).notFound(() => null)",
      ".render(() => null).theme('dark')",
      ".guard(requireUser).render(() => null)",
      ".guard(() => {}).guard(() => {}).render(() => null)",
      ".loading(Skeleton).render(() => null)",
      ".loading(() => null, option).render(() => null)",
      ".loading(() => null, { atPress: { delayMs: -1 } }).render(() => null)",
      ".loading(() => null, { atPress: {} }).render(() => null)",
      ".config({ cache: false }).config({ cache: true }).render(() => null)",
      ".search(name, String).render(() => null)",
      '.param("id", String).search("id", String).render(() => null)',
      '.param("lang", String).render(() => null)',
      '.param("id", String).app("id", "Show it.", () => null).render(() => null)',
    ])
      expect([stages, readPage(`export default page()${stages};`)]).toEqual([stages, null]);
    expect(readLayout("export default layout().loading(() => null, { atPress: true }).render(() => null);")).toBeNull();
    expect(readPage("export default page().loading(() => null, { atPress: true }).render(() => null);")).toEqual({
      args: [],
      hasLoading: true,
    });
  });

  test("reads an entry by its key's kind, and leaves overrides, the generated root layout and a missing file", async () => {
    const root = await makeTempRoot();
    const chain = `${imports}export default layout().render(({ children }) => children);\n`;
    const entry = async (key: string) => {
      const moduleAbsPath = path.join(root, key);
      await writeText(moduleAbsPath, chain);
      return { key, moduleAbsPath };
    };

    expect(await CsrRouteDeclarationReader.readEntry(await entry("./org/_layout.tsx"))).toEqual({ args: [] });
    expect(await CsrRouteDeclarationReader.readEntry(await entry("./org/_index.tsx"))).toBeNull();
    expect(await CsrRouteDeclarationReader.readEntry(await entry("./_overrides.tsx"))).toBeNull();
    expect(await CsrRouteDeclarationReader.readEntry(await entry("./__root_layout.tsx"))).toBeNull();
    expect(
      await CsrRouteDeclarationReader.readEntry({ key: "./gone.tsx", moduleAbsPath: path.join(root, "gone.tsx") }),
    ).toBeNull();
  });
});
