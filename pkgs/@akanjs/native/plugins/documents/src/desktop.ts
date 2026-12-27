// Desktop: a document is the path of a file, kept in the app's folder and never told to the page. The system gives a
// path no right of its own, so what the person may read and write is what the app may, also after a restart. In the
// App Sandbox a file is readable until the app is closed.

import { access, constants, open } from "node:fs/promises";
import { basename, join } from "node:path";
import { base64ToBytes, checkObject, invalidArgs } from "../../../packages/core/src/args.ts";
import { errorCode } from "../../../packages/core/src/errors.ts";
import { AkanNativeError } from "../../../packages/core/src/index.ts";
import { createFinder, type FoundFile, lookUp } from "../../../packages/desktop/src/personFiles.ts";
import { defineDesktopPlugin, type DesktopContext } from "../../../packages/desktop/src/plugin.ts";
import { hearsAccount, keepsForAccount } from "../../account/src/desktopAccount.ts";
import type { DocumentProblem, DocumentsBridge, KeptDocument, ReadDocument } from "./common.ts";
import { DesktopInPlace } from "./desktopInPlace.ts";
import { keepsDocuments } from "./desktopKeeper.ts";
import { DesktopDocumentStore, type StoredDocument } from "./desktopStore.ts";
import { canSwap, swap, versionOf } from "./desktopSwap.ts";

const PROBLEMS: Record<string, DocumentProblem> = {
  ENOENT: "gone",
  ENOTDIR: "gone",
  ENOSPC: "size",
  EDQUOT: "size",
  EFBIG: "size",
  EACCES: "refused",
  EPERM: "refused",
  EROFS: "refused",
  EBUSY: "refused",
  ETXTBSY: "refused",
};

const problemOf = (error: unknown) => PROBLEMS[errorCode(error) ?? ""];

const isRefusal = (error: unknown) => problemOf(error) === "refused";

/** Asks the system by opening the file: macOS keeps the person's folders from an app until they allow it. */
const isReadable = async (path: string) => {
  const file = await open(path, "r");
  await file.close();
};

const isWritable = (path: string) =>
  access(path, constants.W_OK).then(
    () => true,
    () => false,
  );

/** One change of a file at a time, whichever window asks. */
const createQueue = () => {
  const last = new Map<string, Promise<void>>();
  return async <T>(path: string, work: () => Promise<T>): Promise<T> => {
    const before = last.get(path);
    const { promise, resolve } = Promise.withResolvers<void>();
    last.set(path, promise);
    try {
      await before;
      return await work();
    } finally {
      resolve();
      if (last.get(path) === promise) last.delete(path);
    }
  };
};

interface DesktopDocumentsOptions {
  find?: typeof lookUp;
  swaps?: typeof canSwap;
}

export function createDesktopDocuments({ find = lookUp, swaps = canSwap }: DesktopDocumentsOptions = {}) {
  let store: DesktopDocumentStore | null = null;
  let inPlace: DesktopInPlace | null = null;
  const finder = createFinder(find);
  const inTurn = createQueue();
  const opened = () => {
    if (!store || !inPlace) throw new AkanNativeError("INTERNAL", "the documents plugin was not set up");
    return { store, inPlace };
  };
  const lasting = (ctx: DesktopContext) => !ctx.app.sandboxed;

  const lookFor = async ({ path }: StoredDocument): Promise<FoundFile | null> => {
    const found = await finder(path);
    return found?.path === path ? found : null;
  };

  const keptOf = async (ctx: DesktopContext, { id, path }: StoredDocument): Promise<KeptDocument> => ({
    id,
    name: basename(path),
    writable: await isWritable(path),
    lasting: lasting(ctx),
  });

  const readOf = async (ctx: DesktopContext, stored: StoredDocument, found: FoundFile): Promise<ReadDocument> => ({
    ...(await keptOf(ctx, stored)),
    version: versionOf(found),
  });

  const write = async (path: string, content: Uint8Array, version: string | undefined) => {
    const isSame = async () => {
      const found = await find(path);
      if (found?.path !== path) throw Object.assign(new Error(`${path} is gone`), { code: "ENOENT" });
      return version === undefined || versionOf(found) === version;
    };
    if (!(await isSame())) return null;
    await access(path, constants.W_OK); // a swap would take the place of a file that is locked against writing
    if (await swaps(path)) {
      try {
        return await swap(path, content, isSame);
      } catch (error) {
        if (!isRefusal(error)) throw error;
      }
    }
    return opened().inPlace.write(path, content, isSame);
  };

  return defineDesktopPlugin<DocumentsBridge>({
    id: "documents",
    async setup(ctx) {
      const name = ctx.dev ? "akan-native-documents-debug" : "akan-native-documents";
      const kept = new DesktopDocumentStore(lasting(ctx) ? join(ctx.appLocalDataDir, `${name}.json`) : null);
      store = kept;
      inPlace = new DesktopInPlace(join(ctx.appLocalDataDir, name));
      keepsForAccount({ left: () => ({}), forget: () => kept.forget() });
      hearsAccount("documents", (account) => kept.setAccount(account));
      keepsDocuments({
        keep: (path, mime, account = null) => kept.add(path, mime, account)?.id,
        read: async (id, found) => {
          const stored = kept.find(id);
          return stored?.path === found.path ? readOf(ctx, stored, found) : undefined;
        },
      });
      for (const { path, settle } of await inPlace.left())
        inTurn(path, settle).catch((error: unknown) =>
          console.warn(`[akan-native] documents: ${path} could not be made whole yet`, error),
        );
    },
    methods: {
      async recent(_args, ctx) {
        const listed = await Promise.all(
          opened()
            .store.list()
            .map(async (stored) => ((await lookFor(stored)) ? keptOf(ctx, stored) : null)),
        );
        return { documents: listed.filter((one) => one !== null) };
      },

      async open(args, ctx) {
        const { id } = checkObject(args);
        const stored = typeof id === "string" ? opened().store.find(id) : undefined;
        if (!stored) return { reason: "gone" };
        return inTurn(stored.path, async () => {
          const found = await lookFor(stored);
          if (!found) return { reason: "gone" };
          try {
            await isReadable(stored.path);
          } catch (error) {
            const reason = problemOf(error);
            if (reason) return { reason };
            throw error;
          }
          opened().store.opened(stored);
          const { url } = ctx.registerFile(stored.path, stored.mime);
          const document = await readOf(ctx, stored, found);
          return { file: { url, mime: stored.mime, size: found.size, name: document.name, document } };
        });
      },

      async save(args, ctx) {
        const { id, version, data } = checkObject(args);
        if (typeof data !== "string") throw invalidArgs("data must be base64");
        if (version !== undefined && typeof version !== "string") throw invalidArgs("version must be a string");
        const content = base64ToBytes(data);
        const stored = typeof id === "string" ? opened().store.find(id) : undefined;
        if (!stored) return { reason: "gone" };
        return inTurn(stored.path, async () => {
          if (!(await lookFor(stored))) return { reason: "gone" };
          try {
            const written = await write(stored.path, content, version);
            if (written === null) return { reason: "changed" };
            return { document: { ...(await keptOf(ctx, stored)), version: written } };
          } catch (error) {
            const reason = problemOf(error);
            if (reason) return { reason };
            throw new AkanNativeError("INTERNAL", `could not save ${basename(stored.path)}`, { cause: error });
          }
        });
      },
    },
  });
}

export default createDesktopDocuments();
