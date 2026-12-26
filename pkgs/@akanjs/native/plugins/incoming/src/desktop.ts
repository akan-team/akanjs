// Desktop: files a person opens with the app (native.incoming.documents). macOS hands them over as addresses, Windows
// and Linux as a launch's arguments (packages/desktop/src/fileTypes.ts); both arrive as the shell's "opened" event.
// The inbox keeps where a file is, never a copy: it is the person's own, and may be large.
// macOS too: what the app's share extension copied into the App Group (sharedInbox.ts).
import { randomUUID } from "node:crypto";
import { lstat, realpath, stat } from "node:fs/promises";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { openedType } from "../../../packages/core/src/fileTypes.ts";
import { AkanNativeError, mimeFor } from "../../../packages/core/src/index.ts";
import { claimLinks, defineDesktopPlugin, type DesktopContext } from "../../../packages/desktop/src/plugin.ts";
import { hearsAccount } from "../../account/src/desktopAccount.ts";
import { DesktopInbox, type KeptItem, type OpenedFile } from "./desktopInbox.ts";
import type { IncomingApi, IncomingEvents, IncomingFile, IncomingItem, SkippedPart } from "./index.ts";
import { SharedInbox } from "./sharedInbox.ts";

/** A drive that is gone answers after minutes, or never. */
const ANSWERS_WITHIN_MS = 3000;
/** A disk that sleeps takes some seconds to wake, and nothing else waits for a file just opened. */
const OPENS_WITHIN_MS = 30_000;

const isFileUrl = (url: string) => /^file:/i.test(url);

const pathOf = (url: string) => {
  try {
    return fileURLToPath(url);
  } catch {
    return null; // a host that is not this computer
  }
};

interface Found {
  path: string;
  size: number;
  changedAt: number;
}

const look = async (path: string): Promise<Found | null> => {
  //? A link is judged by the file it leads to: a stranger's archive can hold a plan.board that leads to a private key.
  const real = (await lstat(path)).isSymbolicLink() ? await realpath(path) : path;
  const found = await stat(real);
  return found.isFile() ? { path: real, size: found.size, changedAt: found.mtimeMs } : null;
};

/** Looks a file up, at most once at a time for each path: null for one that is not there, or does not answer. */
function createFinder(find: typeof look) {
  const asked = new Map<string, Promise<Found | null>>();
  return async (path: string, withinMs: number): Promise<Found | null> => {
    const answer = asked.get(path) ?? find(path).catch(() => null);
    asked.set(path, answer);
    void answer.then(() => asked.delete(path));
    let timer: Timer | undefined;
    const late = new Promise<null>((resolve) => {
      timer = setTimeout(resolve, withinMs, null);
    });
    return Promise.race([answer, late]).finally(() => clearTimeout(timer));
  };
}

export function createDesktopIncoming({ withinMs = ANSWERS_WITHIN_MS, find = look } = {}) {
  let inbox: DesktopInbox | null = null;
  let shared: SharedInbox | null = null;
  let receiving = 0;
  const finder = createFinder(find);
  /** One address for a file as it is now, however often the list is read, and a new one after the page released it. */
  const served = new Map<string, { url: string; size: number; changedAt: number }>();
  const open = (ctx: DesktopContext) => (inbox ??= new DesktopInbox(ctx.appLocalDataDir, ctx.dev));

  const receive = async (ctx: DesktopContext, urls: readonly string[]) => {
    const { account } = open(ctx);
    receiving++;
    ctx.emit("changed", {});
    try {
      const parts = await Promise.all(
        urls.map(async (url): Promise<OpenedFile | SkippedPart> => {
          const path = pathOf(url);
          const found = path && (await finder(path, OPENS_WITHIN_MS));
          if (!found) return { name: path ? basename(path) : "file", reason: "unreadable" };
          const name = basename(found.path);
          const mime = openedType(ctx.fileTypes, name, mimeFor(name));
          return mime ? { path: found.path, name, mime } : { name, reason: "type" };
        }),
      );
      const files = parts.filter((part) => "path" in part);
      const skipped = parts.filter((part) => "reason" in part);
      open(ctx).add({ id: randomUUID(), at: Date.now(), files, skipped }, account);
    } finally {
      receiving--;
      ctx.emit("changed", {});
    }
  };

  /** A browser asks no second time for a picture it has, so a file changed since gets another address. */
  const addressOf = (ctx: DesktopContext, { size, changedAt }: Found, { path, mime }: OpenedFile) => {
    const known = served.get(path);
    if (known && known.size === size && known.changedAt === changedAt && ctx.servesFile(known.url)) return known.url;
    const { url } = ctx.registerFile(path, mime);
    served.set(path, { url, size, changedAt });
    return url;
  };

  const itemOf = async (ctx: DesktopContext, { files, skipped, ...item }: KeptItem): Promise<IncomingItem> => {
    const parts = await Promise.all(
      files.map(async (file): Promise<IncomingFile | SkippedPart> => {
        const { name, mime, path } = file;
        const found = await finder(path, withinMs);
        try {
          if (found?.path === path) return { url: addressOf(ctx, found, file), mime, size: found.size, name };
        } catch (error) {
          console.warn(`[akan-native] incoming: ${path} cannot be served`, error); // no longer the app's to read
        }
        return { name, reason: "unreadable" };
      }),
    );
    return {
      ...item,
      files: parts.filter((part) => "url" in part),
      skipped: [...skipped, ...parts.filter((part) => "reason" in part)],
    };
  };

  const openShared = (ctx: DesktopContext, appGroupDir: string) => {
    try {
      shared = new SharedInbox(appGroupDir);
      const look = shared.watch(() => ctx.emit("changed", {}));
      ctx.onNativeEvent("window", ({ event, value }) => {
        if (event === "focused" && value === true) look();
      });
    } catch (error) {
      console.error("[akan-native] incoming: what is shared with the app cannot be read", error);
    }
  };

  return defineDesktopPlugin<IncomingApi, IncomingEvents>({
    id: "incoming",
    setup(ctx) {
      if (ctx.appGroupDir) openShared(ctx, ctx.appGroupDir);
      hearsAccount("incoming", (account) => {
        let changed = false;
        try {
          changed = open(ctx).setAccount(account);
        } finally {
          //? Also when the first could not be written: this one may not stay the last person's.
          if (shared?.setAccount(account)) changed = true;
        }
        if (changed) ctx.emit("changed", {});
      });
      if (!ctx.fileTypes.length) return;
      claimLinks(isFileUrl);
      ctx.onNativeEvent("opened", (event) => {
        const files = ((event.urls as string[] | undefined) ?? []).filter(isFileUrl);
        if (files.length)
          receive(ctx, files).catch((error: unknown) =>
            console.error("[akan-native] incoming: an opened file could not be kept", error),
          );
      });
    },
    methods: {
      list: async (_args, ctx) => ({
        items: await Promise.all(
          [...open(ctx).list(), ...(shared?.list() ?? [])].sort((a, b) => a.at - b.at).map((item) => itemOf(ctx, item)),
        ),
        receiving,
      }),
      done(args, ctx) {
        if (typeof args?.id !== "string" || !args.id)
          throw new AkanNativeError("INVALID_ARGS", "id must be the id of an item");
        if (open(ctx).done(args.id) || shared?.done(args.id)) ctx.emit("changed", {});
      },
      takeArrived: (_args, ctx) => ({ count: open(ctx).takeArrived() + (shared?.takeArrived() ?? 0) }),
    },
    events: {
      changed(emit) {
        emit({}); // what changed between the page's first read and its listening would go unheard
        return () => undefined;
      },
    },
  });
}

export default createDesktopIncoming();
