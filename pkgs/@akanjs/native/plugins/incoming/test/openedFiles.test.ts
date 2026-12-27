import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { OpenedFiles } from "../src/openedFiles.ts";

type Launch = { files?: { name: string; getFile(): Promise<File> }[] };

const globals = globalThis as { launchQueue?: unknown; indexedDB?: unknown };
const original = { launchQueue: globals.launchQueue, indexedDB: globals.indexedDB };

/** What OpenedFiles uses of IndexedDB. */
const database = () => {
  const rows = new Map<string, { id: string }>();
  let full = false;
  const request = (result: () => unknown) => {
    const asked: Record<string, unknown> = {};
    queueMicrotask(() => {
      try {
        asked.result = result();
        (asked.onupgradeneeded as (() => void) | undefined)?.();
        (asked.onsuccess as (() => void) | undefined)?.();
      } catch (error) {
        asked.error = error;
        (asked.onerror as (() => void) | undefined)?.();
      }
    });
    return asked;
  };
  /** As in a browser, a row is written when its transaction ends, and that is when a full disk is found out. */
  const transaction = () => {
    const written: { id: string; files: unknown[] }[] = [];
    const deleted: string[] = [];
    const own: { error: Error | null; oncomplete?: () => void; onabort?: () => void } = { error: null };
    setTimeout(() => {
      if (full && written.some(({ files }) => files.length)) {
        own.error = new Error("QuotaExceededError");
        own.onabort?.();
        return;
      }
      for (const row of written) rows.set(row.id, row);
      for (const id of deleted) rows.delete(id);
      own.oncomplete?.();
    });
    const store = {
      transaction: own,
      getAll: () => request(() => [...rows.values()]),
      delete: (id: string) => request(() => void deleted.push(id)),
      put: (row: { id: string; files: unknown[] }) => request(() => void written.push(row)),
    };
    return { objectStore: () => store };
  };
  const opened = { createObjectStore: () => undefined, transaction };
  return { rows, indexedDB: { open: () => request(() => opened) }, fill: () => (full = true) };
};

const handle = (file: File) => ({ name: file.name, getFile: async () => file });

describe("files an installed web app is opened with", () => {
  let launch: ((params: Launch) => void) | undefined;
  let changes: PromiseWithResolvers<void>;
  let db: ReturnType<typeof database>;
  let account: string | null = null;

  beforeEach(() => {
    db = database();
    account = null;
    launch = undefined;
    Object.assign(globals, {
      indexedDB: db.indexedDB,
      launchQueue: { setConsumer: (consumer: typeof launch) => (launch = consumer) },
    });
  });
  afterEach(() => void Object.assign(globals, original));

  const watched = () => {
    changes = Promise.withResolvers<void>();
    const files = new OpenedFiles(() => {
      if (!files.receiving) changes.resolve();
    });
    files.watch(() => account);
    return files;
  };
  const receive = async (params: Launch) => {
    changes = Promise.withResolvers<void>();
    launch?.(params);
    await changes.promise;
  };

  test("are kept until done, each with one address", async () => {
    const files = watched();
    const broken = {
      name: "gone.board",
      getFile: async (): Promise<File> => {
        throw new Error("NotFoundError");
      },
    };
    await receive({ files: [handle(new File(["plan"], "plan.board")), broken] });
    const [item] = await files.list(null);
    expect(item).toMatchObject({
      kind: "open",
      files: [{ name: "plan.board", mime: "application/octet-stream", size: 4 }],
      skipped: [{ name: "gone.board", reason: "unreadable" }],
    });
    expect((await files.list(null))[0]?.files[0]?.url).toBe(item?.files[0]?.url ?? "");
    expect(await files.done("other")).toBe(false);
    expect(await files.done(item?.id ?? "")).toBe(true);
    expect(db.rows.size).toBe(0);
  });

  test("are served as plain bytes unless they are media, and keep their type in `mime`", async () => {
    const files = watched();
    const html = "<p>plan</p>";
    const sent = [
      new File([html], "plan.html", { type: "text/html" }),
      new File(["<svg/>"], "plan.svg", { type: "image/svg+xml" }),
      new File(["png"], "plan.png", { type: "image/png" }),
      new File([html], "plan"),
    ];
    await receive({ files: sent.map(handle) });
    const listed = (await files.list(null))[0]?.files ?? [];
    expect(listed.map(({ mime }) => mime)).toEqual([
      "text/html",
      "image/svg+xml",
      "image/png",
      "application/octet-stream",
    ]);
    const blobs = await Promise.all(listed.map(async ({ url }) => await (await fetch(url)).blob()));
    expect(blobs.map(({ type }) => type)).toEqual([
      "application/octet-stream",
      "image/svg+xml",
      "image/png",
      "application/octet-stream",
    ]);
    expect(await blobs[0]?.text()).toBe(html);
  });

  test("belong to who was signed in, and go to who signs in next when nobody was", async () => {
    const files = watched();
    account = "ann";
    await receive({ files: [handle(new File(["1"], "one.pdf", { type: "application/pdf" }))] });
    account = null;
    await receive({ files: [handle(new File(["2"], "two.pdf", { type: "application/pdf" }))] });
    expect((await files.list(null)).map((item) => item.files[0]?.name)).toEqual(["two.pdf"]);
    expect(await files.claim("bob")).toBe(true);
    expect(await files.claim("bob")).toBe(false);
    expect((await files.list("bob")).map((item) => item.files[0]?.name)).toEqual(["two.pdf"]);
    expect((await files.list("ann")).map((item) => item.files[0]?.name)).toEqual(["one.pdf"]);
  });

  test("one the browser has no room for is named", async () => {
    const files = watched();
    db.fill();
    await receive({ files: [handle(new File(["1"], "big.pdf"))] });
    expect(await files.list(null)).toMatchObject([{ files: [], skipped: [{ name: "big.pdf", reason: "size" }] }]);
  });

  test("a share the page's worker kept is listed beside them, in a browser that opens no files too", async () => {
    const databases = async () => [{ name: "akan-incoming" }];
    Object.assign(globals, { launchQueue: undefined, indexedDB: { ...db.indexedDB, databases } });
    const share = { id: "s", kind: "share", at: Date.now(), text: "Look https://example.com/cat", skipped: [] };
    db.rows.set("s", {
      ...share,
      files: [{ name: "cat.png", blob: new Blob(["png"], { type: "image/png" }) }],
    } as never);
    const files = new OpenedFiles(() => undefined);
    expect(await files.claim("ann")).toBe(true);
    expect(await files.list("ann")).toMatchObject([
      { id: "s", kind: "share", text: "Look", url: "https://example.com/cat", files: [{ name: "cat.png", size: 3 }] },
    ]);
    expect(await files.done("s")).toBe(true);
    expect(db.rows.size).toBe(0);
  });

  test("a browser that opens no files is asked for no database", async () => {
    for (const indexedDB of [undefined, { databases: async () => [{ name: "other" }] }]) {
      Object.assign(globals, { launchQueue: undefined, indexedDB });
      const files = new OpenedFiles(() => undefined);
      files.watch(() => null);
      expect(await files.list(null)).toEqual([]);
      expect(await files.done("x")).toBe(false);
    }
  });
});
