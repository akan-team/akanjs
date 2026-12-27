import "../test/registerDom";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { FetchClient } from "../fetch/client/fetchClient";
import { configureTestEnv } from "../test/testBaseEnv";
import { registerClientRuntime } from "./clientRuntime";
import { resetAuth, setAuth } from "./cookie";
import "./nativeHost";

interface Row {
  id: string;
  account?: string;
}

const databases = new Map<string, Row[]>();
const answered = (result: unknown) => {
  const request: { result: unknown; onsuccess?: () => void } = { result };
  queueMicrotask(() => request.onsuccess?.());
  return request;
};
const indexedDB = {
  open: (name: string) => {
    const store = {
      getAll: () => answered(databases.get(name) ?? []),
      put: (row: Row) => answered(databases.set(name, [row])),
    };
    return answered({ transaction: () => ({ objectStore: () => store }) });
  },
  deleteDatabase: (name: string) => void databases.delete(name),
};
const plan = {
  name: "plan.board",
  getFile: async () => new File(["a plan"], "plan.board"),
  queryPermission: async () => "granted",
  isSameEntry: async () => false,
};
const tokenOf = (id: string) =>
  `header.${Buffer.from(JSON.stringify({ appName: "board", environment: "testing", self: { id } })).toString("base64url")}.sig`;

configureTestEnv("board");
beforeAll(() => {
  Object.assign(window, { indexedDB });
  Object.assign(globalThis, { indexedDB, showOpenFilePicker: async () => [plan] });
  registerClientRuntime({ fetch: FetchClient.build({}, {}).fetch } as never);
});
afterAll(() => void Object.assign(globalThis, { indexedDB: undefined, showOpenFilePicker: undefined }));

test("a file a browser keeps is its person's, and goes with them when they sign out, whatever page they are on", async () => {
  const { filePicker } = await import("akanjs/client/native/file-picker");
  const { documents } = await import("akanjs/client/native/documents");
  const names = async () => (await documents.recent()).documents.map(({ name }) => name);
  setAuth({ jwt: tokenOf("ann") });
  await filePicker.pickFiles({ keep: true });
  expect(await names()).toEqual(["plan.board"]);
  resetAuth({ sessionEnded: true });
  expect(await names()).toEqual([]);
  setAuth({ jwt: tokenOf("ann") });
  expect(await names()).toEqual(["plan.board"]);
  expect([...databases.keys()]).toEqual(["akan-documents"]);
  resetAuth();
  expect(databases.size).toBe(0);
});
