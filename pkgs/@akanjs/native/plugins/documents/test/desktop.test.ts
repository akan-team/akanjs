import { afterAll, afterEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { lookUp } from "../../../packages/desktop/src/personFiles.ts";
import type { DesktopContext } from "../../../packages/desktop/src/plugin.ts";
import { DesktopAccountOwner, hearsAccount } from "../../account/src/desktopAccount.ts";
import type { KeptDocument, OpenedDocument, SavedDocument } from "../src/common.ts";
import { createDesktopDocuments } from "../src/desktop.ts";
import { DesktopInPlace } from "../src/desktopInPlace.ts";
import { documentKeeper, keepsDocuments } from "../src/desktopKeeper.ts";
import { writeWhole } from "../src/desktopSwap.ts";

const root = realpathSync(mkdtempSync(join(tmpdir(), "akan-native-documents-")));
const folder = (name = "of-") => mkdtempSync(join(root, name));
afterEach(() => {
  keepsDocuments(null);
  hearsAccount("documents", () => undefined);
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

const file = (text: string, name = "plan.board", dir = folder()) => {
  const path = join(dir, name);
  writeFileSync(path, text);
  return path;
};
const textOf = (path: string) => readFileSync(path, "utf8");
const base64 = (text: string) => Buffer.from(text).toString("base64");
const windows = process.platform === "win32";
/** Root may write to everything, as in a container. */
const isRoot = process.getuid?.() === 0;

type Options = NonNullable<Parameters<typeof createDesktopDocuments>[0]>;

/** One run of the app over a data folder. */
const start = async (
  data = folder("data-"),
  { dev = false, sandboxed = false, ...options }: Options & { dev?: boolean; sandboxed?: boolean } = {},
) => {
  const served = new Map<string, string>();
  const ctx = {
    app: { id: "com.example.app", name: "Example", version: "1", ...(sandboxed ? { sandboxed: true } : {}) },
    appLocalDataDir: data,
    dev,
    registerFile: (path: string, mime: string) => {
      const url = `/__akan_native/file/${served.size + 1}`;
      served.set(url, path);
      return { url, mime, size: 0 };
    },
  } as unknown as DesktopContext;
  const plugin = createDesktopDocuments(options);
  await plugin.setup?.(ctx);
  const owner = new DesktopAccountOwner(join(data, "account.json"));
  const call = async <T>(method: "open" | "save" | "recent", args = {}) =>
    (await plugin.methods[method]?.(args as never, ctx as never)) as T;
  const keep = async (path: string) => {
    const id = documentKeeper()?.keep(path, "application/vnd.example.board") ?? "";
    const found = await lookUp(path);
    const document = found ? await documentKeeper()?.read(id, found) : undefined;
    if (!document) throw new Error(`${path} was not kept`);
    return document;
  };
  return {
    data,
    served,
    keep,
    signIn: (person: string) => owner.set(person, false),
    signOut: () => owner.set(null, true),
    sessionEnds: () => owner.set(null, false),
    open: (id: string) => call<OpenedDocument>("open", { id }),
    save: ({ id, version }: { id: string; version?: string }, text: string) =>
      call<SavedDocument>("save", { id, version, data: base64(text) }),
    recent: async () => (await call<{ documents: KeptDocument[] }>("recent")).documents,
    call,
  };
};

describe("saving a document of the person on a computer", () => {
  test("replaces the file itself, and the answer is what the next save takes", async () => {
    const { keep, save } = await start();
    const path = file("a plan");
    const document = await keep(path);
    expect(document).toMatchObject({ name: "plan.board", writable: true, lasting: true });
    expect(JSON.stringify(document)).not.toContain(root);
    const first = await save(document, "a new plan");
    expect(textOf(path)).toBe("a new plan");
    if (!first.document) throw new Error("not saved");
    expect((await save(first.document, "a newer plan")).reason).toBeUndefined();
    expect(textOf(path)).toBe("a newer plan");
    expect(readdirSync(join(path, ".."))).toEqual(["plan.board"]);
  });

  test("leaves what another app wrote meanwhile, until the person says to write over it", async () => {
    const { keep, save } = await start();
    const path = file("a plan");
    const document = await keep(path);
    writeFileSync(path, "their plan");
    expect(await save(document, "my plan")).toEqual({ reason: "changed" });
    expect(textOf(path)).toBe("their plan");
    expect(await save({ id: document.id }, "my plan")).toMatchObject({ document: { id: document.id } });
    expect(textOf(path)).toBe("my plan");
  });

  test.each([true, false])("sees a change that comes while it writes (beside the file: %p)", async (beside) => {
    const path = file("a plan");
    let looks = 0;
    const find = async (asked: string) => {
      if (++looks === 3) writeFileSync(path, "their plan");
      return lookUp(asked);
    };
    const { keep, save, data } = await start(undefined, { find, swaps: async () => beside });
    const document = await keep(path);
    expect(await save(document, "my plan")).toEqual({ reason: "changed" });
    expect(looks).toBe(3);
    expect(textOf(path)).toBe("their plan");
    expect(readdirSync(join(path, ".."))).toEqual(["plan.board"]);
    expect(existsSync(join(data, "akan-native-documents"))).toBe(!beside);
    if (!beside) expect(readdirSync(join(data, "akan-native-documents"))).toEqual([]);
  });

  test("lets one of two windows win", async () => {
    const { keep, save } = await start();
    const path = file("a plan");
    const document = await keep(path);
    const answers = await Promise.all([save(document, "left"), save(document, "right")]);
    expect(answers.map(({ reason }) => reason)).toEqual([undefined, "changed"]);
    expect(textOf(path)).toBe("left");
  });

  test("says when the file is gone, renamed or a link to another one now", async () => {
    const { keep, save, open } = await start();
    const path = file("a plan");
    const document = await keep(path);
    renameSync(path, `${path}.old`);
    expect(await save(document, "my plan")).toEqual({ reason: "gone" });
    expect(await open(document.id)).toEqual({ reason: "gone" });
    expect(existsSync(path)).toBe(false);
    if (windows) return;
    const secret = file("a secret", "id_key");
    symlinkSync(secret, path);
    expect(await save(document, "my plan")).toEqual({ reason: "gone" });
    expect(await open(document.id)).toEqual({ reason: "gone" });
    expect(textOf(secret)).toBe("a secret");
  });

  test.skipIf(isRoot)("does not write what the person locked", async () => {
    const { keep, save, recent } = await start();
    const path = file("a plan");
    chmodSync(path, 0o444);
    const document = await keep(path);
    expect(document.writable).toBe(false);
    expect(await save(document, "my plan")).toEqual({ reason: "refused" });
    expect(textOf(path)).toBe("a plan");
    expect(await recent()).toMatchObject([{ writable: false }]);
  });

  test.skipIf(windows || isRoot)("says that the system does not let it read one", async () => {
    const { keep, open } = await start();
    const path = file("a plan");
    const { id } = await keep(path);
    chmodSync(path, 0o000);
    expect(await open(id)).toEqual({ reason: "refused" });
  });

  test.skipIf(windows)("keeps what the file is: its rights, its tags and its second name", async () => {
    const { keep, save } = await start();
    const path = file("a plan");
    chmodSync(path, 0o640);
    const tag = "com.apple.metadata:_kMDItemUserTags";
    if (process.platform === "darwin") Bun.spawnSync(["xattr", "-w", tag, "red", path]);
    const saved = await save(await keep(path), "my plan");
    expect((statSync(path).mode & 0o777).toString(8)).toBe("640");
    if (process.platform === "darwin")
      expect(Bun.spawnSync(["xattr", "-p", tag, path]).stdout.toString().trim()).toBe("red");
    const second = join(folder(), "same.board");
    linkSync(path, second);
    if (!saved.document) throw new Error("not saved");
    expect((await save(saved.document, "my second plan")).reason).toBeUndefined();
    expect([textOf(path), textOf(second)]).toEqual(["my second plan", "my second plan"]);
  });

  test.skipIf(windows || isRoot)("writes into a file whose folder is not the person's", async () => {
    const { keep, save, data } = await start();
    const path = file("a plan");
    chmodSync(join(path, ".."), 0o555);
    const saved = await save(await keep(path), "a longer plan");
    chmodSync(join(path, ".."), 0o755);
    expect(saved.reason).toBeUndefined();
    expect(textOf(path)).toBe("a longer plan");
    expect(readdirSync(join(data, "akan-native-documents"))).toEqual([]);
  });

  test("takes ids alone, never a path", async () => {
    const { save, open, call } = await start();
    const path = file("a plan");
    for (const id of [path, "", "../plan.board"]) {
      expect(await save({ id }, "my plan")).toEqual({ reason: "gone" });
      expect(await open(id)).toEqual({ reason: "gone" });
    }
    expect(textOf(path)).toBe("a plan");
    await expect(call("save", { id: "x", data: 1 })).rejects.toThrow("base64");
    await expect(call("save", { id: "x", data: "%%" })).rejects.toThrow("base64");
    await expect(call("save", { id: "x", data: "", version: 1 })).rejects.toThrow("version");
  });
});

describe("a write into the file itself that did not end", () => {
  const same = async () => true;
  const full = Object.assign(new Error("no space left"), { code: "ENOSPC" });
  /** Writes half of it, as far as the disk goes. */
  const half = (path: string, content: Uint8Array) => writeWhole(path, content.subarray(0, content.length / 2));

  test("brings the old content back when the disk is full", async () => {
    const [waiting, path] = [folder("data-"), file("the old plan")];
    let writes = 0;
    const inPlace = new DesktopInPlace(waiting, async (to, content) => {
      if (++writes > 1) return writeWhole(to, content);
      await half(to, content);
      throw full;
    });
    await expect(inPlace.write(path, Buffer.from("the new plan"), same)).rejects.toThrow("no space left");
    while (readdirSync(waiting).length || !writes) await Bun.sleep(1);
    expect(textOf(path)).toBe("the old plan");
  });

  test("brings it back at the next start when even that failed, since the page was told that it is not saved", async () => {
    const [waiting, path] = [folder("data-"), file("the old plan")];
    const inPlace = new DesktopInPlace(waiting, async (to, content) => {
      await half(to, content);
      throw full;
    });
    await inPlace.write(path, Buffer.from("the new plan"), same).catch(() => undefined);
    expect(textOf(path)).toBe("the ol");
    for (const { settle } of await new DesktopInPlace(waiting).left()) await settle();
    expect(textOf(path)).toBe("the old plan");
    expect(readdirSync(waiting)).toEqual([]);
  });

  test("ends at the next start after a kill, unless the file is whole or somebody else's by then", async () => {
    const killed = async (then?: (path: string) => void) => {
      const [data, path] = [folder("data-"), file("the old plan")];
      const waiting = join(data, "akan-native-documents");
      const written = Promise.withResolvers<void>();
      void new DesktopInPlace(waiting, async (to, content) => {
        await half(to, content);
        written.resolve();
        return new Promise<never>(() => {});
      }).write(path, Buffer.from("the new plan"), same);
      await written.promise;
      expect(textOf(path)).toBe("the ne");
      then?.(path);
      const { keep, open } = await start(data);
      if (existsSync(path)) await open((await keep(path)).id); // waits for its turn
      return { path, left: readdirSync(waiting).length };
    };
    const torn = await killed();
    expect([textOf(torn.path), torn.left]).toEqual(["the new plan", 0]);
    const empty = await killed((path) => truncateSync(path, 0));
    expect([textOf(empty.path), empty.left]).toEqual(["the new plan", 0]);
    const whole = await killed((path) => writeFileSync(path, "the old plan"));
    expect([textOf(whole.path), whole.left]).toEqual(["the old plan", 0]);
    const theirs = await killed((path) => writeFileSync(path, "their plan"));
    expect([textOf(theirs.path), theirs.left]).toEqual(["their plan", 0]);
    expect((await killed((path) => rmSync(path))).left).toBe(1); // a drive that is not there now
  });
});

describe("the documents a computer keeps", () => {
  test("are found again after a restart, the last one opened first, without those that are gone", async () => {
    const first = await start();
    const paths = ["one", "two", "three"].map((name) => file(name, `${name}.board`));
    const [one] = [
      await first.keep(paths[0] ?? ""),
      await first.keep(paths[1] ?? ""),
      await first.keep(paths[2] ?? ""),
    ];
    expect((await first.keep(paths[0] ?? "")).id).toBe(one.id);
    rmSync(paths[2] ?? "");
    const { recent, open, served } = await start(first.data);
    expect((await recent()).map(({ name }) => name)).toEqual(["one.board", "two.board"]);
    const { file: opened } = await open((await recent())[1]?.id ?? "");
    expect(opened).toMatchObject({ name: "two.board", size: 3, mime: "application/vnd.example.board" });
    expect(served.get(opened?.url ?? "")).toBe(paths[1] ?? "");
    expect((await recent()).map(({ name }) => name)).toEqual(["two.board", "one.board"]);
    expect(JSON.stringify([opened, await recent()])).not.toContain(root);
    expect(await (await start(first.data, { dev: true })).recent()).toEqual([]);
  });

  test("are a hundred at most", async () => {
    const { keep, recent } = await start();
    const dir = folder();
    for (let i = 0; i < 102; i++) await keep(file(`${i}`, `${i}.board`, dir));
    const names = (await recent()).map(({ name }) => name);
    expect([names.length, names[0], names.at(-1)]).toEqual([100, "101.board", "2.board"]);
  });

  test("belong to who opened them, and go when they sign out", async () => {
    const { keep, recent, save, open, signIn, signOut, sessionEnds, data } = await start();
    signIn("ann");
    const path = file("a plan");
    const document = await keep(path);
    sessionEnds();
    expect(await recent()).toEqual([]);
    expect(await save(document, "my plan")).toEqual({ reason: "gone" });
    signIn("ann");
    expect(await recent()).toHaveLength(1);
    signIn("ben");
    expect(await recent()).toEqual([]);
    expect(await open(document.id)).toEqual({ reason: "gone" });
    signIn("ann");
    expect(await recent()).toEqual([]);
    const again = await keep(path);
    signOut();
    expect(await save(again, "my plan")).toEqual({ reason: "gone" });
    signIn("ann");
    expect(await recent()).toEqual([]);
    expect(textOf(join(data, "akan-native-documents.json"))).not.toContain(basename(path));
    expect(textOf(path)).toBe("a plan");
  });

  test("go with the person on a full disk too", async () => {
    const { keep, signIn, signOut, data } = await start();
    signIn("ann");
    await keep(file("a plan"));
    const fullDisk = join(data, "akan-native-documents.json.next"); // a folder where the next list is written
    mkdirSync(fullDisk);
    expect(signOut).toThrow();
    rmSync(fullDisk, { recursive: true });
    const next = await start(data);
    next.signIn("ann");
    expect(await next.recent()).toEqual([]);
  });

  test("opened while nobody was signed in are for who signs in next", async () => {
    const { keep, recent, signIn } = await start();
    await keep(file("a plan"));
    expect(await recent()).toHaveLength(1);
    signIn("ann");
    expect(await recent()).toHaveLength(1);
    signIn("ben");
    expect(await recent()).toEqual([]);
  });

  test("of a drive that does not answer hold nothing else up", async () => {
    const [near, far] = [file("near", "near.board"), file("far", "far.board")];
    let answers = true;
    const find = (path: string) => (path === far && !answers ? new Promise<null>(() => {}) : lookUp(path));
    const { keep, recent } = await start(undefined, { find });
    await keep(near);
    await keep(far);
    answers = false;
    expect((await recent()).map(({ name }) => name)).toEqual(["near.board"]);
  });

  test("last until a sandboxed app is closed, which leaves no list behind", async () => {
    const { keep, recent, data } = await start(undefined, { sandboxed: true });
    expect((await keep(file("a plan"))).lasting).toBe(false);
    expect(await recent()).toHaveLength(1);
    expect(existsSync(join(data, "akan-native-documents.json"))).toBe(false);
  });
});
