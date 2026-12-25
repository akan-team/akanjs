import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { rewriteDeclarationRelativeSpecifiers } from "./build";

test("a declaration names its neighbours by a path that TypeScript follows from a plain import", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "akan-declarations-"));
  const files = {
    "service.d.ts": "",
    "service/index.d.ts": "",
    "service/cache.adaptor.d.ts": "",
    "service/sql/index.d.ts": "",
    "service/sql/driver.d.ts": [
      'import type { A } from "..";',
      'import { B } from "../cache.adaptor";',
      'export * from "../../service";',
      'export declare const c: import("../..").C & import("../sql").D & import("..").E;',
      'export { F } from "./missing";',
      'export { G } from "postgres";',
    ].join("\n"),
    "index.d.ts": "",
  };
  await Promise.all(Object.entries(files).map(([file, text]) => Bun.write(path.join(dir, file), text)));
  await rewriteDeclarationRelativeSpecifiers(dir);
  expect((await Bun.file(path.join(dir, "service/sql/driver.d.ts")).text()).split("\n")).toEqual([
    'import type { A } from "../index.js";',
    'import { B } from "../cache.adaptor.js";',
    'export * from "../../service.js";',
    'export declare const c: import("../../index.js").C & import("../sql/index.js").D & import("../index.js").E;',
    'export { F } from "./missing";',
    'export { G } from "postgres";',
  ]);
  await rm(dir, { recursive: true });
});
