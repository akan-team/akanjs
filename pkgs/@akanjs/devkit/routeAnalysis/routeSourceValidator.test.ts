import { describe, expect, test } from "bun:test";

import { RouteSourceValidator } from "./routeSourceValidator";

const validate = (source: string, kind: "page" | "layout", rootLayout = false) =>
  RouteSourceValidator.validateRouteSourceExports(source, `page/_${kind}.tsx`, kind, { rootLayout });

describe("RouteSourceValidator", () => {
  test("refuses an export only the generated root layout defines on an app's root layout, which it would ignore", () => {
    const layout = "export default rootLayout().render(({ children }) => children);";
    for (const source of [
      `${layout}\nexport const LevelBoundary = ({ children }) => children;`,
      `${layout}\nexport { Boundary as LevelBoundary } from "./boundary";`,
      `${layout}\nexport function McpAppRoot({ children }) { return children; }`,
    ]) {
      const name = source.includes("McpAppRoot") ? "McpAppRoot" : "LevelBoundary";
      expect(() => validate(source, "layout", true)).toThrow(
        `unsupported export "${name}" in page/_layout.tsx: ${name} belongs to the root layout Akan.js generates, which never reads one from an app's layout`,
      );
      expect(() => validate(source, "layout")).toThrow(
        new RegExp(`unsupported export "${name}" in page/_layout\\.tsx$`),
      );
    }
  });

  test("reads every form of an export beside the chain, and none of a type", () => {
    const page = "export default page().render(() => null);";
    for (const [named, message] of [
      ["export const { head } = heads;", "exports head beside its page() chain"],
      ["export const [head, ...rest] = heads;", 'unsupported export "rest"'],
      ['export * as head from "./head";', "exports head beside its page() chain"],
      ['export { a as head } from "./head";', "exports head beside its page() chain"],
      ['export * as tools from "./tools";', 'unsupported export "tools"'],
      ['export /* all */ * from "./tools";', "export * is not allowed"],
    ] as const)
      expect(() => validate(`${named}\n${page}`, "page"), named).toThrow(message);
    for (const named of [
      "export interface Props {}",
      "export type { Props } from './props';",
      "export { type Props } from './props';",
      "export type * from './props';",
      'const sample = `\nexport * from "./tools";\n`;',
    ])
      expect(() => validate(`${named}\n${page}`, "page"), named).not.toThrow();
  });

  test("leaves a page that does not parse to the bundler", () => {
    expect(() => validate("export default page().render(() => null);\nconst broken = {{;", "page")).not.toThrow();
  });

  test("rejects root-layout-only exports on a nested layout and on a page", () => {
    const source = ["export default layout().render(() => null);", "export const wsConnect = true;"].join("\n");

    expect(() => validate(source, "layout")).toThrow('unsupported export "wsConnect"');
    expect(() => validate(source, "page")).toThrow('unsupported export "wsConnect"');
  });
});

describe("RouteSourceValidator route chains", () => {
  const chain = (source: string, kind: "page" | "layout", pattern: string) =>
    RouteSourceValidator.validateRouteSourceExports(source, `page/${kind}.tsx`, kind, { pattern });

  test("reads params, search names, prompt, apps, guard and devOnly off a page() chain without evaluating it", () => {
    const source = [
      'import { page } from "akanjs/client";',
      "export default page()",
      '  .param("projectId", ID, { desc: "The project." })',
      '  .search("status", String)',
      "  .search(dynamicName, String)",
      "  .guard(() => signedIn())",
      "  .config({ transition: 'stack', devOnly: true })",
      '  .prompt("briefProject", "Brief one project.")',
      '  .app("showProject", "Show one project.", ({ projectId }) => null)',
      '  .app("showBoard", "Show its board.", ({ projectId }) => null)',
      "  .render(async ({ projectId, showProject }) => showProject);",
    ].join("\n");
    expect(chain(source, "page", "/:lang/project/:projectId")).toEqual({
      devOnly: true,
      chain: {
        kind: "page",
        params: ["projectId"],
        prompt: "briefProject",
        apps: ["showProject", "showBoard"],
        search: ["status"],
        guarded: true,
      },
    });
  });

  test("names a [segment] the page did not declare and a .param() the path lacks", () => {
    expect(() => chain("export default page().render(() => null);", "page", "/:lang/org/:orgId")).toThrow(
      'sits under [orgId] but declares no .param("orgId")',
    );
    expect(() => chain('export default page().param("orgId", ID).render(() => null);', "page", "/:lang/org")).toThrow(
      'declares .param("orgId") but no [orgId] segment is in its path',
    );
    expect(() =>
      chain('export default page().param("lang", String).render(() => null);', "page", "/:lang/org"),
    ).toThrow('declares .param("lang"), which every route receives undeclared');
    // A layout may leave a segment undeclared.
    expect(() =>
      chain("export default layout().render(({ children }) => children);", "layout", "/:lang/org/:orgId"),
    ).not.toThrow();
  });

  test("refuses named exports beside a chain, a chain in the wrong file kind, and a computed name", () => {
    expect(() =>
      chain(["export default page().render(() => null);", "export const pageConfig = {};"].join("\n"), "page", "/"),
    ).toThrow("exports pageConfig beside its page() chain");
    expect(() => chain("export default layout().render(() => null);", "page", "/")).toThrow(
      "is a page file but exports layout()",
    );
    expect(() => chain("export default page().render(() => null);", "layout", "/")).toThrow(
      "is a layout file but exports page()",
    );
    expect(() => chain("export default page().param(name, ID).render(() => null);", "page", "/:lang/:x")).toThrow(
      ".param() takes a string literal first",
    );
    expect(() => chain('export default page().app(name, "x", () => null).render(() => null);', "page", "/")).toThrow(
      ".app() takes a string literal first",
    );
    expect(() => chain("export default page().config({ devOnly: flag }).render(() => null);", "page", "/")).toThrow(
      "devOnly must be a literal true or false",
    );
    const indirect = [
      'const memo = page().app("showMemo", "x", () => null).render(() => null);',
      "export default memo;",
    ];
    expect(() => chain(indirect.join("\n"), "page", "/")).toThrow('exports its chain through "memo"');
    const renamed = [indirect[0], "export { memo as default };"];
    expect(() => chain(renamed.join("\n"), "page", "/")).toThrow('exports its chain through "memo"');
  });

  test("refuses a default function in place of a chain", () => {
    const source = [
      "export default function Page() { return null; }",
      "export const pageConfig = { devOnly: false };",
    ].join("\n");
    expect(() => chain(source, "page", "/")).toThrow("has no route chain as its default export");
    expect(() => chain("export default function Layout() { return null; }", "layout", "/")).toThrow(
      "write `export default layout()…`",
    );
  });
});
