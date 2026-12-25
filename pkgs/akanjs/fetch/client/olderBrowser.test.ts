import { afterEach, beforeEach, expect, test } from "bun:test";
import type { SerializedArg, SerializedSignal } from "akanjs/signal";
import { becomeOlderBrowser } from "../../test/olderBrowser.fixture";
import { FetchClient } from "./fetchClient";

const arg = (type: SerializedArg["type"], name: string): SerializedArg => ({ type, name, refName: "String" });
const returns = { refName: "String" };
const note = {
  prefix: "note",
  slice: {},
  endpoint: {
    notesOf: { type: "query", args: [arg("param", "owner"), arg("search", "tag")], returns },
    writeNote: { type: "mutation", args: [arg("body", "text")], returns },
  },
} as unknown as SerializedSignal;

const { fetch } = globalThis;
let sent: { url: string; body: unknown }[] = [];
let putBack = () => {};

beforeEach(() => {
  sent = [];
  globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
    sent.push({ url: String(url), body: init?.body });
    return Response.json("answered");
  }) as unknown as typeof globalThis.fetch;
  putBack = becomeOlderBrowser();
});
afterEach(() => {
  putBack();
  globalThis.fetch = fetch;
});

const clientOf = () => {
  const client = new FetchClient("https://api.example", {}, { note });
  return client.handler as unknown as Record<string, (...args: string[]) => Promise<unknown>>;
};

test("a query is sent, with its search arguments, from a browser at the floor", async () => {
  expect(await clientOf().notesOf?.("ann", "a b")).toBe("answered");
  expect(sent.map(({ url }) => url)).toEqual(["https://api.example/note/notesOf/ann?tag=a+b"]);
});

test("a mutation is sent from a browser at the floor", async () => {
  expect(await clientOf().writeNote?.("hello")).toBe("answered");
  expect(sent).toEqual([{ url: "https://api.example/note/writeNote", body: JSON.stringify({ text: "hello" }) }]);
});

//? Before Chrome 124 and in Safari 16.4 `fetch` rejects with an `AbortError` whatever the signal's own reason is.
test("a read that ran out of time says so where fetch does not pass the signal's reason on", async () => {
  globalThis.fetch = ((_url: unknown, init?: RequestInit) =>
    new Promise((_resolve, reject) => {
      const stop = () => reject(new DOMException("The user aborted a request.", "AbortError"));
      init?.signal?.addEventListener("abort", stop, { once: true });
    })) as unknown as typeof globalThis.fetch;
  const notesOf = new FetchClient("https://api.example", {}, { note }).handler.notesOf as unknown as (
    owner: string,
    tag: string,
    option: { timeout?: number; retry?: false; signal?: AbortSignal },
  ) => Promise<unknown>;
  await expect(notesOf("ann", "a", { timeout: 20, retry: false })).rejects.toMatchObject({ statusCode: 408 });
  const leaving = new AbortController();
  const left = notesOf("bob", "b", { retry: false, signal: leaving.signal });
  leaving.abort();
  await expect(left).rejects.toMatchObject({ name: "AbortError" });
});
