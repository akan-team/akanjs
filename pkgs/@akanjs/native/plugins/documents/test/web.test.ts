import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { akanNativeGlobal } from "../../../packages/core/src/boot.ts";
import { WebDocuments } from "../src/webDocuments.ts";
import { type FakeDatabase, fakeDatabase } from "./fakeDatabase.fixture.ts";
import { asHandle, FakeHandle } from "./fakeHandle.fixture.ts";

const globals = globalThis as { indexedDB?: unknown; showOpenFilePicker?: unknown };
const original = { indexedDB: globals.indexedDB, showOpenFilePicker: globals.showOpenFilePicker };
const bytes = (text: string) => new TextEncoder().encode(text);

let db: FakeDatabase;
let person = "anon";
let documents: WebDocuments;

beforeEach(() => {
  db = fakeDatabase();
  person = "anon";
  Object.assign(globals, { indexedDB: db.indexedDB, showOpenFilePicker: async () => [] });
  akanNativeGlobal().person = () => person;
  documents = new WebDocuments();
});
afterEach(() => {
  Object.assign(globals, original);
  delete akanNativeGlobal().person;
});

const keep = async (handle: FakeHandle) => {
  const document = await documents.keep(asHandle(handle), await handle.getFile());
  if (!document) throw new Error(`${handle.name} was not kept`);
  return document;
};

describe("a browser's file handles", () => {
  test("save into the file, and the answer is what the next save takes", async () => {
    const plan = new FakeHandle("plan.board", "a plan");
    const document = await keep(plan);
    expect(document).toMatchObject({ name: "plan.board", writable: true, lasting: true });
    const saved = await documents.save(document.id, document.version, bytes("my plan"));
    expect(plan.text).toBe("my plan");
    expect((await documents.save(document.id, saved.document?.version, bytes("my new plan"))).reason).toBeUndefined();
    expect(plan.text).toBe("my new plan");
  });

  test("leave what another app wrote, also while the browser writes", async () => {
    const plan = new FakeHandle("plan.board", "a plan");
    const { id, version } = await keep(plan);
    plan.change("their plan");
    expect(await documents.save(id, version, bytes("my plan"))).toEqual({ reason: "changed" });
    const read = (await documents.open(id)).file?.document;
    plan.onWrite = () => plan.change("their next plan");
    expect(await documents.save(id, read?.version, bytes("my plan"))).toEqual({ reason: "changed" });
    expect(plan.text).toBe("their next plan");
    plan.onWrite = () => undefined;
    expect((await documents.save(id, undefined, bytes("my plan"))).reason).toBeUndefined();
    expect(plan.text).toBe("my plan");
  });

  test("ask the person where the browser wants it, and say when they refuse or the file is gone", async () => {
    const plan = new FakeHandle("plan.board", "a plan");
    plan.rights = { read: "prompt", readwrite: "prompt" };
    const { id, version } = await keep(plan);
    expect((await documents.open(id)).file?.name).toBe("plan.board");
    expect((await documents.save(id, version, bytes("my plan"))).reason).toBeUndefined();
    expect(plan.asked).toEqual(["read", "readwrite"]);
    Object.assign(plan, { answer: "denied", rights: { read: "prompt", readwrite: "prompt" } });
    expect(await documents.save(id, version, bytes("mine"))).toEqual({ reason: "refused" });
    expect(await documents.open(id)).toEqual({ reason: "refused" });
    expect(await documents.recent()).toEqual([]);
    Object.assign(plan, { rights: { read: "granted", readwrite: "granted" }, isThere: false });
    expect(await documents.save(id, version, bytes("mine"))).toEqual({ reason: "gone" });
    expect(await documents.open(id)).toEqual({ reason: "gone" });
    expect(await documents.recent()).toEqual([]);
    expect(await documents.save("other", version, bytes("mine"))).toEqual({ reason: "gone" });
  });

  test("are listed once each, the last one opened first, a hundred at most", async () => {
    const [one, two] = [new FakeHandle("one", "1"), new FakeHandle("two", "2")];
    const { id } = await keep(one);
    await keep(two);
    expect((await keep(one)).id).toBe(id);
    expect((await documents.recent()).map(({ name }) => name)).toEqual(["one", "two"]);
    documents = new WebDocuments();
    await documents.open((await documents.recent())[1]?.id ?? "");
    expect((await documents.recent()).map(({ name }) => name)).toEqual(["two", "one"]);
    for (let i = 0; i < 100; i++) await keep(new FakeHandle(`${i}`, ""));
    const names = (await documents.recent()).map(({ name }) => name);
    expect([names.length, names[0], names.at(-1)]).toEqual([100, "99", "0"]);
  });

  test("belong to who is signed in, and one kept while nobody was to who signs in next", async () => {
    const { id, version } = await keep(new FakeHandle("plan.board", "a plan"));
    person = "ann";
    expect(await documents.recent()).toHaveLength(1);
    person = "anon";
    expect(await documents.recent()).toEqual([]);
    expect(await documents.save(id, version, bytes("mine"))).toEqual({ reason: "gone" });
    person = "ben";
    expect(await documents.recent()).toEqual([]);
    expect(db.rows("akan-documents").size).toBe(0);
  });

  test("a browser that stores nothing hands the file over without a document", async () => {
    db.fill();
    const plan = new FakeHandle("plan.board", "a plan");
    expect(await documents.keep(asHandle(plan), await plan.getFile())).toBeUndefined();
  });

  test("reach the page from the file dialog, with a type of the app's own", async () => {
    const plan = new FakeHandle("plan.board", "a plan");
    const asked: unknown[] = [];
    let refusesTypes = false;
    const pick = async (options: { types?: unknown }) => {
      asked.push(options);
      if (refusesTypes && options.types) throw new TypeError("Extension is not valid");
      return [plan];
    };
    Object.assign(globals, { showOpenFilePicker: pick });
    const { web } = await import("../../file-picker/src/web.ts");
    const { web: page } = await import("../src/web.ts");
    const choose = async (options: object) => (await web.methods.pickFiles?.(options))?.files[0];
    const picked = await choose({ keep: true, types: ["board", "image/*"] });
    expect(picked).toMatchObject({ name: "plan.board", size: 6, document: { name: "plan.board", lasting: true } });
    expect(asked[0]).toEqual({
      multiple: false,
      types: [{ accept: { "application/octet-stream": [".board"], "image/*": [] } }],
    });
    const { id = "", version } = picked?.document ?? {};
    await page.methods.save?.({ id, version, data: btoa("my plan") });
    expect(plan.text).toBe("my plan");
    refusesTypes = true;
    expect((await choose({ keep: true, types: ["a-very-long-ending-of-a-file"] }))?.document?.id).toBe(id);
    Object.assign(globals, {
      showOpenFilePicker: () => Promise.reject(new DOMException("closed", "AbortError")),
    });
    expect(await choose({ keep: true })).toBeUndefined();
  });
});
