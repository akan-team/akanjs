import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { runtimeFixtureTables } from "../routeAnalysis/runtimeTable.fixture";
import { writeText as write } from "../test/testHelpers";
import { RouteRuntime } from "../transforms/routeRuntime";
import { RouteHandoffs } from "./routeHandoffs";

const models = ["memo", "note", "tag"];
const client = 'import { fetch } from "@apps/demo/client";\n';

let root = "";
let handoffs: RouteHandoffs;
const file = (name: string) => path.join(root, name);
const referenceOf = (model: string) => file(`apps/demo/lib/__client/${model}.ref.ts`);
const readOf = async (sources: Record<string, string>) => {
  for (const [name, source] of Object.entries(sources)) await write(file(name), source);
  return handoffs.read(Object.keys(sources).map(file));
};

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "akan-route-handoffs-"));
  const { demo } = await runtimeFixtureTables();
  const runtime = new RouteRuntime(root, demo, new Set());
  handoffs = new RouteHandoffs(root, runtime, new Map(models.map((model) => [model, referenceOf(model)])));
});
afterAll(async () => await rm(root, { recursive: true, force: true }));

describe("the models a route's server modules hand to client components", () => {
  test("are those whose init, view, edit or slice a server module names, whichever module of the route names it", async () => {
    const read = await readOf({
      "apps/demo/page/board.tsx": `${client}export const Board = () => fetch.initMemoInBoard();\n`,
      "apps/demo/ui/NoteCard.tsx": `${client}export const card = (id: string) => fetch.viewNote(id);\n`,
      "apps/demo/ui/plain.ts": "export const plain = 1;\n",
    });

    expect(read).toEqual({ referenceFiles: [referenceOf("memo"), referenceOf("note")], unread: null });
  });

  test("include a model whose slice is read from `fetch.slice`", async () => {
    const read = await readOf({
      "apps/demo/page/tags.tsx": `${client}export const Tags = () => [fetch.slice.tag, fetch.tagCount()];\n`,
    });

    expect(read.referenceFiles).toEqual([referenceOf("tag")]);
  });

  test("leave out a model whose endpoint is only called, since a plain result brings no component a store to read", async () => {
    const read = await readOf({
      "apps/demo/page/count.tsx": `${client}export const Count = async () => [await fetch.memoNote(), await fetch.tagCount()];\n`,
    });

    expect(read).toEqual({ referenceFiles: [], unread: null });
  });

  test("do not count every model for a server module that copies the names of a slice it was handed", async () => {
    const read = await readOf({
      "apps/demo/page/board.tsx": `${client}export const Board = () => fetch.initMemoInBoard();\n`,
      "apps/demo/ui/copy.ts":
        'import type { SliceMeta } from "akanjs/fetch";\nexport const copy = (slice: SliceMeta) => ({ refName: slice.refName, sliceName: slice.sliceName, argLength: 0 });\n',
    });

    expect(read).toEqual({ referenceFiles: [referenceOf("memo")], unread: null });
  });

  test("are every model once a server module picks the name at run time, and say which file and line", async () => {
    const read = await readOf({
      "apps/demo/page/board.tsx": `${client}export const Board = () => fetch.initMemoInBoard();\n`,
      "apps/demo/page/any.tsx": `${client}\nexport const Any = (name: string) => (fetch as never)[name];\n`,
    });

    expect(read.referenceFiles).toEqual(models.map(referenceOf));
    expect(read.unread?.file).toBe("apps/demo/page/any.tsx");
    expect(read.unread?.why).toStartWith("line 3: ");
  });

  test("are every model once a server module takes `fetch` from the server barrel, where its names are not read", async () => {
    const read = await readOf({
      "apps/demo/page/served.tsx":
        'import { Memo } from "@apps/demo/client";\nimport { fetch } from "@apps/demo/server";\nexport const Served = (id: string) => [Memo, fetch.viewMemo(id)];\n',
    });

    expect(read.referenceFiles).toEqual(models.map(referenceOf));
    expect(read.unread).toEqual({
      file: "apps/demo/page/served.tsx",
      why: "line 2: `fetch` comes from the server barrel, where the names read from it are not checked; take it from the client barrel",
    });
  });

  test("do not count the server barrel's `fetch` where the file hands nothing over, nor a generated file", async () => {
    const read = await readOf({
      "apps/demo/page/ping.tsx":
        'import { fetch } from "@apps/demo/server";\nexport const ping = () => fetch.memoNote();\n',
      "apps/demo/page/typed.tsx":
        'import type { fetch } from "@apps/demo/server";\nexport type View = ReturnType<typeof fetch.viewMemo>;\n',
      "apps/demo/server.ts": 'import { fetch } from "./lib/useServer";\nexport const view = fetch.viewMemo;\n',
      "apps/demo/lib/useServer.ts": 'import { fetch } from "./sig";\nexport const view = fetch.viewMemo;\n',
    });

    expect(read).toEqual({ referenceFiles: [], unread: null });
  });

  test("do not count a service that calls an endpoint through the server barrel and slices an array of its own", async () => {
    const read = await readOf({
      "apps/demo/lib/memo/memo.service.ts":
        'import { fetch } from "../useServer";\nexport const scan = async (ips: string[]) => [ips.slice(0, 1), await fetch.memoNote(), { fetch: 1 }.fetch];\n',
    });

    expect(read).toEqual({ referenceFiles: [], unread: null });
  });

  test("do not count a store, whose actions name and pick models only in the browser", async () => {
    const read = await readOf({
      "apps/demo/page/board.tsx": `${client}export const Board = () => fetch.initMemoInBoard();\n`,
      "apps/demo/lib/note/note.store.ts": `${client}export const open = (id: string) => [fetch.viewNote(id), fetch.slice.tag];\n`,
      "apps/demo/lib/tag/tag.store.ts": `${client}export const any = (name: string) => (fetch as never)[name];\n`,
    });

    expect(read).toEqual({ referenceFiles: [referenceOf("memo")], unread: null });
  });

  test("are every model once the server barrel's `fetch` is indexed, passed on or taken apart", async () => {
    const taken = 'import { fetch } from "@apps/demo/server";\n';
    const unreadOf = async (name: string, body: string) =>
      (await readOf({ [`apps/demo/page/${name}.tsx`]: `${taken}${body}\n` })).unread?.file;

    expect(
      await unreadOf("indexed", "export const any = (name: string) => [name.slice(1), (fetch as never)[name]];"),
    ).toBe("apps/demo/page/indexed.tsx");
    expect(
      await unreadOf("passed", "export const all = (use: (api: unknown) => void) => [[].slice(), use(fetch)];"),
    ).toBe("apps/demo/page/passed.tsx");
    expect(
      await unreadOf("apart", "const { viewMemo } = fetch;\nexport const view = (id: string) => viewMemo(id);"),
    ).toBe("apps/demo/page/apart.tsx");
    expect(await unreadOf("sliced", "export const tags = () => fetch.slice.tag;")).toBe("apps/demo/page/sliced.tsx");
  });

  test("are every model once a file passes the server barrel's `fetch` on, or a server module loads it as it runs", async () => {
    const lineOf = async (name: string, source: string) =>
      Number(
        (await readOf({ [`apps/demo/common/${name}.ts`]: source })).unread?.why.match(/^line (\d+): `fetch`/)?.[1],
      );

    expect(await lineOf("named", 'export { a } from "./a";\nexport { fetch as api } from "@apps/demo/server";\n')).toBe(
      2,
    );
    expect(await lineOf("star", 'export * from "../server";\n')).toBe(1);
    expect(await lineOf("space", 'export * as server from "../server";\n')).toBe(1);
    expect(await lineOf("listed", 'import { fetch } from "../server";\nexport { fetch };\n')).toBe(1);
    expect(
      await lineOf(
        "loaded",
        'export const view = async () => {\n  const { fetch } = await import("../server");\n  return fetch.viewMemo("1");\n};\n',
      ),
    ).toBe(2);
    expect(
      await readOf({
        "apps/demo/common/lib.ts": 'export { lib } from "../server";\nexport type { fetch } from "../server";\n',
        "apps/demo/common/count.ts":
          'export const count = async (ids: string[]) => [ids.slice(1), (await import("../server")).fetch.tagCount()];\n',
      }),
    ).toEqual({ referenceFiles: [], unread: null });
  });

  test("name only models with a reference file, so a model the app's sync wrote none for adds nothing", async () => {
    const { demo } = await runtimeFixtureTables();
    const only = new RouteHandoffs(
      root,
      new RouteRuntime(root, demo, new Set()),
      new Map([["memo", referenceOf("memo")]]),
    );
    await write(
      file("apps/demo/page/both.tsx"),
      `${client}export const both = [fetch.initMemoInBoard(), fetch.viewNote("1")];\n`,
    );

    expect(await only.read([file("apps/demo/page/both.tsx")])).toEqual({
      referenceFiles: [referenceOf("memo")],
      unread: null,
    });
  });
});
