// Desktop: files a person opens with the app (native.incoming.documents). macOS hands them over as addresses, Windows
// and Linux as a launch's arguments (packages/desktop/src/fileTypes.ts); both arrive as the shell's "opened" event.
// The inbox keeps where a file is, never a copy: it is the person's own, and may be large.
import { randomUUID } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { openedType } from "../../../packages/core/src/fileTypes.ts";
import { AkanNativeError, mimeFor } from "../../../packages/core/src/index.ts";
import { claimLinks, defineDesktopPlugin, type DesktopContext } from "../../../packages/desktop/src/plugin.ts";
import { DesktopInbox, type OpenedFile, type OpenedItem } from "./desktopInbox.ts";
import type { IncomingApi, IncomingEvents, IncomingItem, SkippedPart } from "./index.ts";

const isFileUrl = (url: string) => /^file:/i.test(url);

const pathOf = (url: string) => {
  try {
    return fileURLToPath(url);
  } catch {
    return null; // a host that is not this computer
  }
};

export function createDesktopIncoming() {
  let inbox: DesktopInbox | null = null;
  /** One address for a file however often the list is read, and a new one after the page released it. */
  const served = new Map<string, string>();
  const open = (ctx: DesktopContext) => (inbox ??= new DesktopInbox(ctx.appLocalDataDir, ctx.dev));

  const receive = (ctx: DesktopContext, urls: readonly string[]) => {
    const files: OpenedFile[] = [];
    const skipped: SkippedPart[] = [];
    for (const url of urls) {
      const path = pathOf(url);
      const name = path ? basename(path) : "file";
      const mime = path && openedType(ctx.fileTypes, name, mimeFor(name));
      if (!path || !existsSync(path) || !statSync(path).isFile()) skipped.push({ name, reason: "unreadable" });
      else if (!mime) skipped.push({ name, reason: "type" });
      else files.push({ path, name, mime });
    }
    open(ctx).add({ id: randomUUID(), at: Date.now(), files, skipped });
    ctx.emit("changed", {});
  };

  const itemOf = (ctx: DesktopContext, { id, at, files, skipped }: OpenedItem): IncomingItem => {
    const item: IncomingItem = { id, kind: "open", at, files: [], skipped: [...skipped] };
    for (const { path, name, mime } of files) {
      try {
        const { size } = statSync(path);
        const known = served.get(path);
        const url = known && ctx.servesFile(known) ? known : ctx.registerFile(path, mime).url;
        served.set(path, url);
        item.files.push({ url, mime, size, name });
      } catch {
        item.skipped.push({ name, reason: "unreadable" }); // moved, deleted, or no longer the app's to read
      }
    }
    return item;
  };

  return defineDesktopPlugin<IncomingApi, IncomingEvents>({
    id: "incoming",
    setup(ctx) {
      if (!ctx.fileTypes.length) return;
      claimLinks(isFileUrl);
      ctx.onNativeEvent("opened", (event) => {
        const files = ((event.urls as string[] | undefined) ?? []).filter(isFileUrl);
        if (files.length) receive(ctx, files);
      });
    },
    methods: {
      list: (_args, ctx) => ({
        items: open(ctx)
          .list()
          .map((item) => itemOf(ctx, item)),
        receiving: 0,
      }),
      done(args, ctx) {
        if (typeof args?.id !== "string" || !args.id)
          throw new AkanNativeError("INVALID_ARGS", "id must be the id of an item");
        if (open(ctx).done(args.id)) ctx.emit("changed", {});
      },
      setAccount(args, ctx) {
        if (open(ctx).setAccount(args?.account || null)) ctx.emit("changed", {});
      },
      takeArrived: (_args, ctx) => ({ count: open(ctx).takeArrived() }),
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
