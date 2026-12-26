import { afterAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { akanLintPlugin } from "../lint/plugin";
import { akanRuleScopes } from "../lint/preset/akanRuleScopes";
import { CliError } from "../util/cliError";
import { ClientServerBoundary } from "./clientServerBoundary";

const rule = "no-import-server-in-client";

describe("ClientServerBoundary", () => {
  test("holds the messages of the lint rule", () => {
    expect(ClientServerBoundary.rules.map(({ hint }) => hint)).toEqual(
      Object.values(akanLintPlugin.rules[rule].meta.messages),
    );
  });

  test("checks the files the lint rule covers", () => {
    const scope = akanRuleScopes.find((each) => each.rules.includes(rule));
    if (!scope) throw new Error(`the preset scopes no file to ${rule}`);
    const matches = (globs: string[], file: string) => globs.some((glob) => new Bun.Glob(glob).match(file));
    const covered = (file: string) => matches(scope.files, file) && !matches(scope.excludeFiles ?? [], file);
    const files = [
      "page/_index.tsx",
      "page/(main)/books/_layout.ts",
      "ui/Card.tsx",
      "ui/Recipe/card.ts",
      "webkit/useThing.ts",
      "common/format.ts",
      "lib/book/book.store.ts",
      "lib/book/book.constant.ts",
      "lib/book/Book.Unit.tsx",
      "lib/book/book.service.ts",
      "lib/book/book.signal.ts",
      "lib/book/book.store.test.ts",
      "page/_index.test.tsx",
      "srvkit/bookApi.ts",
      "env/env.server.ts",
      "main.ts",
      "client.ts",
      "background.ts",
      "lib/book/background.ts",
    ];
    for (const file of files)
      expect([file, ClientServerBoundary.isClientFile(file)]).toEqual([file, covered(`apps/a/${file}`)]);
  });

  test("names a value import of server code, and lets a type-only import through", () => {
    const found = ClientServerBoundary.serverImportsOf(
      "apps/a/page/_index.tsx",
      [
        'import type { BookApi } from "../srvkit";',
        'import { fetch } from "@apps/a/client";',
        'import { BookApi } from "../srvkit";',
        'import { cnst, type Book } from "../lib/book/book.service";',
        'import "akanjs/server";',
        'import * as srv from "../lib/srv";',
        'import { useServer } from "../lib/useServer";',
      ].join("\n"),
    );
    expect(found.map(({ line, specifier }) => [line, specifier])).toEqual([
      [3, "../srvkit"],
      [4, "../lib/book/book.service"],
      [5, "akanjs/server"],
      [6, "../lib/srv"],
      [7, "../lib/useServer"],
    ]);
  });

  test("names a re-export and an import() of server code, and lets a re-export of types through", () => {
    const found = ClientServerBoundary.serverImportsOf(
      "apps/a/common/signing.ts",
      [
        'export { signWithVault } from "../srvkit/vault";',
        'export * from "../lib/book/book.service";',
        'export * as sig from "../lib/sig";',
        'export type { VaultOption } from "../srvkit/vault";',
        'export { type VaultOption as Option } from "../srvkit/vault";',
        'export type * from "../srvkit/vault";',
        'export { formatBytes } from "@libs/util/common";',
        'export type Vault = typeof import("../srvkit/vault");',
        "export const sign = async () => {",
        '  const { signWithVault } = await import("../srvkit/vault");',
        "  // eslint-disable-next-line akan/no-import-server-in-client -- runs in a script only",
        '  await import(/* the server entry */ "@apps/a/server");',
        '  const { Chart } = await import("../ui/Chart");',
        "};",
      ].join("\n"),
    );
    expect(found.map(({ line, specifier }) => [line, specifier])).toEqual([
      [1, "../srvkit/vault"],
      [2, "../lib/book/book.service"],
      [3, "../lib/sig"],
      [10, "../srvkit/vault"],
    ]);
  });

  test("honours the suppressions the lint plugin honours", () => {
    const silencedImport = [
      'import { fetch } from "@apps/a/client";',
      "// eslint-disable-next-line akan/no-import-server-in-client -- reads the build id the server stamps",
      'import { buildId } from "../srvkit/buildId";',
      'import { BookApi } from "../srvkit";',
    ].join("\n");
    expect(ClientServerBoundary.serverImportsOf("apps/a/ui/A.tsx", silencedImport).map(({ line }) => line)).toEqual([
      4,
    ]);
    const silencedAtTheEnd = [
      'import { fetch } from "@apps/a/client"; // eslint-disable-next-line akan/no-import-server-in-client -- a build id',
      'import { buildId } from "../srvkit/buildId";',
    ].join("\n");
    expect(ClientServerBoundary.serverImportsOf("apps/a/ui/A.tsx", silencedAtTheEnd)).toEqual([]);
    const silencedFile = [
      "/* eslint-disable akan/no-import-server-in-client -- quotes banned imports */",
      'import "../srvkit";',
    ].join("\n");
    expect(ClientServerBoundary.serverImportsOf("apps/a/ui/A.tsx", silencedFile)).toEqual([]);
    const otherRule = [
      "// eslint-disable-next-line akan/no-web-storage -- not akan/no-import-server-in-client",
      'import "../srvkit";',
    ].join("\n");
    expect(ClientServerBoundary.serverImportsOf("apps/a/ui/A.tsx", otherRule)).toHaveLength(1);
  });

  describe("on disk", () => {
    let root = "";
    afterAll(async () => {
      if (root) await rm(root, { recursive: true, force: true });
    });

    test("fails a build naming each import, and passes one that imports none", async () => {
      root = await mkdtemp(path.join(tmpdir(), "akan-boundary-"));
      const app = path.join(root, "apps", "a");
      await Bun.write(path.join(app, "page", "_index.tsx"), 'import { BookApi } from "../srvkit";\n');
      await Bun.write(path.join(app, "page", "books.test.tsx"), 'import { BookApi } from "../srvkit";\n');
      await Bun.write(path.join(app, "srvkit", "index.ts"), 'export { BookApi } from "./bookApi";\n');
      await Bun.write(path.join(app, "lib", "book", "book.service.ts"), 'import * as db from "../db";\n');
      const lib = path.join(root, "libs", "l");
      await Bun.write(path.join(lib, "webkit", "useThing.ts"), 'import { srv } from "../lib/srv";\n');
      const error = await ClientServerBoundary.assert([app, lib], root).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(CliError);
      expect((error as CliError).code).toBe("checkFailed");
      expect((error as CliError).message).toContain('apps/a/page/_index.tsx:1 "../srvkit"');
      expect((error as CliError).message).toContain('libs/l/webkit/useThing.ts:1 "../lib/srv"');
      expect((error as CliError).message).not.toContain("books.test.tsx");
      expect((error as CliError).message).not.toContain("book.service.ts");
      await Bun.write(path.join(app, "page", "_index.tsx"), 'import type { BookApi } from "../srvkit";\n');
      await Bun.write(path.join(lib, "webkit", "useThing.ts"), 'import { st } from "../lib/st";\n');
      expect(await ClientServerBoundary.assert([app, lib], root)).toBe(2);
    });
  });
});
