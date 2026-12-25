// Desktop: Bun's fetch from and to the file, in the Bun Worker, so a hidden window changes nothing. The app has to run:
// what a quit cuts short goes on at the next start.
import { defineDesktopPlugin } from "../../../packages/desktop/src/plugin.ts";
import { keepsForAccount } from "../../account/src/desktopAccount.ts";
import { baseDirs } from "../../filesystem/src/desktop.ts";
import { DesktopTransfers, type DesktopTransfersOptions } from "./desktopTransfers.ts";
import type { TransfersApi, TransfersEvents } from "./index.ts";

export function createDesktopTransfers(options: Partial<DesktopTransfersOptions> = {}) {
  let transfers: DesktopTransfers | null = null;
  const opened = () => {
    if (!transfers) throw new Error("the transfers plugin was not set up");
    return transfers;
  };
  return defineDesktopPlugin<TransfersApi, TransfersEvents>({
    id: "transfers",
    setup(ctx) {
      const opened = new DesktopTransfers(ctx, {
        dirsFor: baseDirs,
        send: globalThis.fetch,
        retryAfter: 1000,
        pageStarts: 5000,
        ...options,
      });
      transfers = opened;
      opened.open();
      keepsForAccount(opened);
      ctx.onQuit(() => opened.close());
    },
    methods: {
      download: (args, ctx) => opened().start("download", args, ctx),
      upload: (args, ctx) => opened().start("upload", args, ctx),
      list: () => ({ transfers: opened().list() }),
      pause: (args) => opened().pause(args),
      resume: (args) => opened().resume(args),
      cancel: (args) => opened().cancel(args),
    },
    events: {
      progress: () => () => {},
      end: (emit) => {
        opened().tell(emit);
        return () => {};
      },
    },
  });
}

export default createDesktopTransfers();
