import { isNativeShell } from "akanjs/client";
import { isCompanionWindow } from "./companionWindow";
import { IncomingInbox } from "./incomingInbox";

/** Opens the page the app names for what other apps send and for the files opened with it, once for each item. */
export class NativeIncoming {
  constructor(readonly open: (page: string) => void) {}

  listen() {
    const page = window.__AKAN_MOBILE_TARGET__?.incomingPage;
    if (!page || !isNativeShell()) return () => undefined;
    let live = true;
    const ask = (incoming: { takeArrived: () => Promise<{ count: number }> }) => {
      void isCompanionWindow()
        .then((companion) => (companion || !live ? { count: 0 } : incoming.takeArrived()))
        .then(({ count }) => {
          if (live && count > 0) this.open(page);
        })
        .catch(() => undefined);
    };
    const stop = IncomingInbox.watch({
      onReady: (incoming) => {
        if (incoming) ask(incoming);
      },
      onChange: ask,
    });
    return () => {
      live = false;
      stop();
    };
  }
}
