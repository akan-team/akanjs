import { describe, expect, test } from "bun:test";
import { createTempModule, tempRoots } from "@akanjs/devkit/test/testHelpers";
import { PageRunner } from "./page.runner";

const track = tempRoots();

type GetContent = (
  scanInfo: unknown,
  dict: { Model: string; model: string; appName: string; clientPath: string },
) => { filename: string; content: string };

// The CRUD page scaffolds render source a fresh workspace ships with, so it must pass typecheck and lint unedited.
const templates = [
  { name: "crudPages list", path: "@akanjs/devkit/templates/crudPages/page.tsx" },
  { name: "crudPages new", path: "@akanjs/devkit/templates/crudPages/new/page.tsx" },
  { name: "crudPages detail", path: "@akanjs/devkit/templates/crudPages/[__model__Id]/page.tsx" },
  { name: "crudPages edit", path: "@akanjs/devkit/templates/crudPages/[__model__Id]/edit/page.tsx" },
  { name: "crudSinglePage", path: "@akanjs/devkit/templates/crudSinglePage/page.tsx" },
] as const;

const dict = { Model: "Task", model: "task", appName: "myapp", clientPath: "@apps/myapp/client" } as const;

const renderContent = async (path: string, clientPath: string = dict.clientPath) => {
  const mod = (await import(path)) as { default: GetContent };
  return mod.default(null, { ...dict, clientPath }).content;
};

describe("crud page scaffolds", () => {
  for (const { name, path } of templates) {
    test(`${name}: parses, so a render callback that awaits is declared async`, async () => {
      const content = await renderContent(path);
      expect(() => new Bun.Transpiler({ loader: "tsx" }).transformSync(content)).not.toThrow();
    });

    test(`${name}: app client imports use the @apps/* alias`, async () => {
      const content = await renderContent(path);
      // Bare `from "myapp/client"` (no @apps/ prefix) fails module resolution in a generated app.
      expect(content).not.toMatch(/from\s+["']myapp\/(client|lib|server)/);
      if (content.includes("/client")) expect(content).toContain('from "@apps/myapp/client"');
    });

    test(`${name}: a lib module imports its own lib's client`, async () => {
      const content = await renderContent(path, "@libs/shared/client");
      expect(content).not.toContain("@apps/");
      if (content.includes("/client")) expect(content).toContain('from "@libs/shared/client"');
    });

    test(`${name}: has the landmark and, past a record of no known name, the heading a move to it is led to`, async () => {
      const content = await renderContent(path);
      expect(content.match(/<main\b/g)).toHaveLength(1);
      expect(content.match(/<h1\b/g) ?? []).toHaveLength(name === "crudPages detail" ? 0 : 1);
    });

    test(`${name}: no unused named imports`, async () => {
      const content = await renderContent(path);
      for (const [, names] of content.matchAll(/import\s+(?:type\s+)?\{([^}]+)\}\s+from/g)) {
        for (const raw of names.split(",")) {
          const symbol = raw.replace(/^\s*type\s+/, "").trim();
          if (!symbol) continue;
          const usages = content.split(new RegExp(`\\b${symbol}\\b`)).length - 1;
          expect(usages, `unused import "${symbol}" in ${name}`).toBeGreaterThan(1);
        }
      }
    });
  }
});

describe("PageRunner", () => {
  test("creates CRUD pages at default and custom base paths", async () => {
    const { app, module } = track(await createTempModule("post"));
    const runner = new PageRunner();

    await runner.createCrudPage(module, { app, basePath: null, single: false });
    expect(await Bun.file(`${app.cwdPath}/page/(demo)/(public)/post/new/_index.tsx`).exists()).toBe(true);
    expect(await Bun.file(`${app.cwdPath}/page/(demo)/(public)/post/[postId]/_index.tsx`).exists()).toBe(true);

    await runner.createCrudPage(module, { app, basePath: "page/custom/post", single: true });
    expect(await Bun.file(`${app.cwdPath}/page/custom/post/_index.tsx`).exists()).toBe(true);
  });
});
