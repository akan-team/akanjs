import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { RscReactImportGuard } from "./rscReactImportGuard";

let root = "";
const repoModules = path.resolve(import.meta.dir, "../../../../node_modules");

const files = {
  "ui/Counter.tsx": `\nimport { useMemo, useState as state } from "react";\nexport const Counter = () => state(useMemo(() => 0, []))[0];\n`,
  "ui/index.ts": `export { Counter } from "./Counter";\n`,
  "page/count.tsx": `import { Counter } from "../ui";\nexport default () => <Counter />;\n`,
  "webkit/useTick.tsx": `import { useEffect } from "react";\nexport const useTick = () => useEffect(() => {}, []);\n`,
  "ui/Clock.tsx": `import { useTick } from "../webkit/useTick";\nexport const Clock = () => { useTick(); return null; };\n`,
  "page/clock.tsx": `import { Clock } from "../ui/Clock";\nexport default () => <Clock />;\n`,
  "common/hooks.ts": `export { useReducer } from "react";\n`,
  "ui/Sum.tsx": `import { useReducer } from "../common/hooks";\nexport const Sum = () => useReducer((sum: number) => sum + 1, 0)[0];\n`,
  "page/sum.tsx": `import { Sum } from "../ui/Sum";\nexport default () => <Sum />;\n`,
  "page/own.tsx": `import { useState } from "react";\nexport default () => useState(0)[0];\n`,
  "node_modules/toast/index.js": `"use client";\nimport { createContext } from "react";\nexport const Toaster = createContext(null);\n`,
  "node_modules/toast/package.json": `{ "name": "toast", "type": "module", "main": "index.js" }`,
  "ui/Toaster.tsx": `export { Toaster } from "toast";\n`,
  "page/toast.tsx": `import { Toaster } from "../ui/Toaster";\nexport default () => String(Toaster);\n`,
  "page/portal.tsx": `import { createPortal } from "react-dom";\nexport default () => createPortal(null, document.body);\n`,
  "page/root.tsx": `import { createRoot } from "react-dom/client";\nexport default () => String(createRoot);\n`,
  "page/server.tsx": `import React, { cache, type RefObject, Suspense, useCallback, useEffect, useId, type useRef } from "react";
import type { useLayoutEffect } from "react";
export type { Dispatch } from "react";
import { preload } from "react-dom";
const useState = (value: number) => [value];
type Hooks = typeof useRef | typeof useLayoutEffect | RefObject<null>;
const read = cache(() => useState(1)[0]);
export default (props: { hooks?: Hooks }) => (
  <Suspense fallback={useId()}>
    <React.Fragment>{String(useCallback(() => read(), [])) + String(preload) + String(props.hooks)}</React.Fragment>
  </Suspense>
);
`,
  "page/sample.tsx": `const sample = \`
import { useState } from "react";
export const Counter = () => useState(0);
\`;
export default () => <pre>{sample}</pre>;
`,
};

const guard = async (page: string, minify: boolean) => {
  const entry = path.join(root, `${path.basename(page)}.entry.ts`);
  await writeFile(entry, `export const pages = { page: () => import("./${page}") };\n`);
  const result = await Bun.build({
    entrypoints: [entry],
    outdir: path.join(root, "out", path.basename(page)),
    target: "bun",
    format: "esm",
    metafile: true,
    minify,
    external: ["react", "react/*", "react-dom", "react-dom/*"],
  });
  expect(result.success).toBe(true);
  await RscReactImportGuard.assert(result, root);
};

const refusalOf = (page: string, minify = false) =>
  guard(page, minify).then(
    () => null,
    (error: Error) => error.message.split("\n"),
  );

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "rsc-react-"));
  for (const [file, source] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), source);
  }
  for (const name of ["react", "react-dom"])
    await symlink(path.join(repoModules, name), path.join(root, "node_modules", name), "junction");
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("RscReactImportGuard", () => {
  test("names the file, the line, the hook, what to add and the way from the page", async () => {
    for (const minify of [false, true])
      expect(await refusalOf("page/count.tsx", minify)).toEqual([
        '[PagesBundleBuilder] ui/Counter.tsx:2 imports useState from "react", which React has in the browser only, and no page loads on the server with it. Add "use client" as the first line of ui/Counter.tsx. It is reached through:',
        "  count.tsx.entry.ts",
        "  → import() page/count.tsx",
        "  → ui/index.ts",
        "  → ui/Counter.tsx",
      ]);
  });

  test("puts the directive on the component, not on the hook it calls, a re-export of the hook or a package", async () => {
    const remedies = {
      "page/clock.tsx": 'Add "use client" as the first line of ui/Clock.tsx.',
      "page/sum.tsx": 'Add "use client" as the first line of ui/Sum.tsx.',
      "page/toast.tsx": 'Add "use client" as the first line of ui/Toaster.tsx.',
      "page/own.tsx": 'Move what uses it out of page/own.tsx into a component file that begins with "use client".',
    };
    for (const [page, remedy] of Object.entries(remedies)) expect((await refusalOf(page))?.[0]).toContain(remedy);
  });

  test("refuses what react-dom has in the browser only", async () => {
    expect((await refusalOf("page/portal.tsx"))?.[0]).toContain(
      'page/portal.tsx:1 imports createPortal from "react-dom"',
    );
    expect((await refusalOf("page/root.tsx"))?.[0]).toContain('page/root.tsx imports "react-dom/client"');
  });

  test("passes a page that only names a hook: an unused import, a type, a local of the same name, a code sample", async () => {
    for (const minify of [false, true])
      for (const page of ["page/server.tsx", "page/sample.tsx"]) expect(await refusalOf(page, minify)).toBeNull();
  });

  test("reads what a server component may import off the installed React", async () => {
    const names = await RscReactImportGuard.serverNames(path.dirname(repoModules));

    expect(["cache", "useId", "Suspense", "default"].filter((name) => !names.get("react")?.has(name))).toEqual([]);
    expect(["useState", "useEffect", "createContext"].filter((name) => names.get("react")?.has(name))).toEqual([]);
    expect([names.get("react-dom")?.has("preload"), names.get("react-dom")?.has("createPortal")]).toEqual([
      true,
      false,
    ]);
  });
});
