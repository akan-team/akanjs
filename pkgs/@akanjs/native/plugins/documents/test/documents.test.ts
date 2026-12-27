import { afterEach, describe, expect, test } from "bun:test";
import { installMockHost, type MockHost } from "../../../packages/core/src/testing.ts";
import manifest from "../native-plugin.json";
import { documents, type ReadDocument } from "../src/index.ts";

let host: MockHost | null = null;
afterEach(() => {
  host?.uninstall();
  host = null;
});

const document: ReadDocument = { id: "one", name: "plan.board", writable: true, lasting: true, version: "6-1" };
type Answers = Record<string, (args: Record<string, unknown>) => unknown>;
const install = (methods: Answers) => {
  host = installMockHost({ platform: "ios", plugins: { documents: { methods } } });
  return host;
};
const codeOf = (promise: Promise<unknown>) =>
  promise.then(
    () => "resolved",
    (error: { code?: string }) => error.code,
  );

describe("documents", () => {
  test("an app from before it has none of its methods, which the manifest tells the stores' apps", async () => {
    expect(manifest.methods).toEqual([...documents.methods]);
    expect(manifest.optional).toEqual(manifest.methods);
    host = installMockHost({
      platform: "android",
      plugins: { incoming: { methods: { list: () => ({ items: [] }) } } },
    });
    expect(documents.methods.map((method) => documents.isSupported(method))).toEqual([false, false, false]);
    expect(await codeOf(documents.recent())).toBe("UNSUPPORTED");
  });

  test("sends the id, the version and the bytes, and no version to write over a change", async () => {
    const { requests } = install({ save: ({ version }) => (version ? { reason: "changed" } : { document }) });
    expect(await documents.save({ document, data: "계획" })).toEqual({ saved: false, reason: "changed" });
    const bytes = new Uint8Array([0, 255]);
    expect(await documents.save({ document, data: bytes, overwrite: true })).toEqual({ saved: true, document });
    await documents.save({ document, data: new Blob([bytes]) });
    expect(requests.map(({ args }) => args)).toEqual([
      { id: "one", version: "6-1", data: Buffer.from("계획").toString("base64") },
      { id: "one", data: "AP8=" },
      { id: "one", version: "6-1", data: "AP8=" },
    ]);
  });

  test("answers a file, or why there is none", async () => {
    const file = { url: "/__akan_native/file/a", name: "plan.board", mime: "text/plain", size: 6, document };
    const answers: unknown[] = [{ file }, { reason: "gone" }, { reason: "refused" }];
    install({ open: () => answers.shift() });
    expect(await documents.open({ id: "one" })).toEqual({ file });
    expect(await documents.open({ id: "one" })).toEqual({ file: null, reason: "gone" });
    expect(await documents.open({ id: "one" })).toEqual({ file: null, reason: "refused" });
  });

  test("refuses what is no document or no content before it asks the host", async () => {
    const { requests } = install({ save: () => ({ document }), open: () => ({}) });
    const { version: _, ...listed } = document;
    expect(await codeOf(documents.save({ document: listed as ReadDocument, data: "x" }))).toBe("INVALID_ARGS");
    expect(await codeOf(documents.save({ document: null as never, data: "x" }))).toBe("INVALID_ARGS");
    expect(await codeOf(documents.save({ document, data: { a: 1 } as never }))).toBe("INVALID_ARGS");
    expect(await codeOf(documents.save({ document, data: "x", overwrite: "yes" as never }))).toBe("INVALID_ARGS");
    expect(await codeOf(documents.open({ id: 3 as never }))).toBe("INVALID_ARGS");
    expect(requests).toEqual([]);
  });
});
