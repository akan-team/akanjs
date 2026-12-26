import { afterEach, expect, test } from "bun:test";
import type { KeptEnd } from "../src/index.ts";
import { runEnds, runEndsSent } from "../src/index.ts";
import { resetRuntime, runtime, type Transport } from "../src/runtime.ts";

const g = globalThis as { __AKAN_NATIVE__?: unknown };
afterEach(() => {
  resetRuntime();
  delete g.__AKAN_NATIVE__;
});

const crash: KeptEnd = {
  kind: "crash",
  name: "EXC_BAD_ACCESS (SIGSEGV)",
  stack: "at Shop + 0x285b8",
  version: "1.4.0",
  build: "57",
  bundle: null,
  at: 1_000,
  count: 2,
  sentAt: null,
};

function shell(answer: (method: string, args: unknown) => unknown) {
  const asked: unknown[] = [];
  runtime().transport = {
    send: async (request: { id: number; plugin: string; method: string; args?: unknown }) => {
      asked.push([request.plugin, request.method, request.args]);
      return { v: 1, id: request.id, ...(answer(request.method, request.args) as object) };
    },
  } as unknown as Transport;
  return asked;
}

test("a page is told of the runs that ended badly and says which it has sent", async () => {
  const asked = shell((method) => ({ ok: true, ...(method === "ends" ? { result: { ends: [crash] } } : {}) }));
  const ends = await runEnds();
  await runEndsSent(ends);
  expect(ends).toEqual([crash]);
  expect(asked).toEqual([
    ["$host", "ends", undefined],
    ["$host", "endsSent", { at: [1_000] }],
  ]);
});

test("a shell built before this call and the web have none", async () => {
  shell(() => ({ ok: false, error: { code: "NOT_FOUND", message: "unknown host method ends" } }));
  expect(await runEnds()).toEqual([]);
  runtime().transport = null;
  expect(await runEnds()).toEqual([]);
  await runEndsSent([]);
});
