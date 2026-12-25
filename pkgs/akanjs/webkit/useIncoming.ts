"use client";
import type { IncomingItem, IncomingList } from "akanjs/client/native/incoming";
import { useEffect, useState } from "react";
import { IncomingInbox } from "./incomingInbox";

export interface UseIncoming {
  /** What other apps sent and `done` has not removed, oldest first. */
  items: IncomingItem[];
  /** How many more are still being copied: a file from a cloud drive takes a while. */
  receiving: number;
  /** False until the list was read once. */
  ready: boolean;
  /** Removes an item with its files: call it once the server has it, or when the person drops it. */
  done: (id: string) => Promise<void>;
}

interface Received extends IncomingList {
  ready: boolean;
}

/** What other apps shared with this one, for the signed-in account: `native.incoming`, or `shareTarget()` on the web. */
export const useIncoming = (): UseIncoming => {
  const [received, setReceived] = useState<Received>({ items: [], receiving: 0, ready: false });
  useEffect(() => {
    let reads = 0;
    const read = (incoming: { list: () => Promise<IncomingList> }) => {
      const own = ++reads;
      void incoming
        .list()
        .catch(() => ({ items: [], receiving: 0 }))
        .then((list) => {
          if (own === reads) setReceived({ ...list, ready: true });
        });
    };
    const stop = IncomingInbox.watch({
      onReady: (incoming) => {
        if (incoming) read(incoming);
        else setReceived({ items: [], receiving: 0, ready: true });
      },
      onChange: read,
    });
    return () => {
      reads = -1;
      stop();
    };
  }, []);
  return { ...received, done: IncomingInbox.done };
};
