import { afterEach, beforeEach, expect, test } from "bun:test";
import { becomeOlderBrowser } from "../../test/olderBrowser.fixture";
import { rscBodyOf } from "./rscBody";
import { chunkImportOf } from "./rscChunkImport";
import { readInitialRsc } from "./rscInlineStream";

let putBack = () => {};
beforeEach(() => {
  putBack = becomeOlderBrowser();
});
afterEach(() => {
  putBack();
  globalThis.__RSC_CHUNKS__ = globalThis.__RSC_CLOSED__ = undefined;
});

const bytesOf = (text: string) => new TextEncoder().encode(text);

test("the document's own rows are read, and their end seen, in a browser at the floor", async () => {
  globalThis.__RSC_CHUNKS__ = [[1, '0:"page"\n']];
  globalThis.__RSC_CLOSED__ = true;
  const { rows, streamed } = readInitialRsc();
  expect(await new Response(rows()).text()).toBe('0:"page"\n');
  expect(await streamed).toBeUndefined();
});

test("a page request's body settles with its last byte in a browser at the floor", async () => {
  const { stream, whole } = rscBodyOf(new Response(bytesOf("rows")).body as ReadableStream<Uint8Array>, {});
  expect(await new Response(stream).text()).toBe("rows");
  expect(await whole).toBeUndefined();
});

test("a page request's body rejects when the answer breaks off in a browser at the floor", async () => {
  const broken = new ReadableStream<Uint8Array>({ pull: (controller) => controller.error(new TypeError("cut")) });
  const { stream, whole } = rscBodyOf(broken, {});
  await expect(new Response(stream).text()).rejects.toThrow();
  await expect(whole).rejects.toThrow();
});

const relOf = (...known: string[]) => ({ supports: (rel: string) => known.includes(rel) }) as DOMTokenList;
const slowImports = () => {
  const underWay: string[] = [];
  let most = 0;
  const load = async (id: string) => {
    most = Math.max(most, underWay.push(id));
    await Bun.sleep(1);
    underWay.pop();
    if (id === "gone") throw new TypeError(id);
    return id;
  };
  return { load, most: () => most };
};

test("chunks load one after another where WebKit crashes on two at once, and one that fails holds up none", async () => {
  const { load, most } = slowImports();
  const importChunk = chunkImportOf(load, relOf("preload"));
  const settled = await Promise.allSettled(["a", "gone", "b"].map(importChunk));
  expect(settled.map(({ status }) => status)).toEqual(["fulfilled", "rejected", "fulfilled"]);
  expect(most()).toBe(1);
});

test("chunks load together in every other browser", async () => {
  const { load, most } = slowImports();
  const importChunk = chunkImportOf(load, relOf("preload", "modulepreload"));
  expect(await Promise.all(["a", "b", "c"].map(importChunk))).toEqual(["a", "b", "c"]);
  expect(most()).toBe(3);
});
