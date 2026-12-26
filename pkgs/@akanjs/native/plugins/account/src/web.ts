import { defineWebPlugin } from "../../../packages/core/src/index.ts";
import type { AccountApi } from "./index.ts";

type Listener = (account: string | null) => Promise<void>;

const listeners = new Map<string, Listener>();

/** Tells a plugin of this page who is signed in, each time the page does: the same person again, too. */
export const hearsAccount = (plugin: string, listener: Listener) => void listeners.set(plugin, listener);

export const web = defineWebPlugin<AccountApi>({
  methods: {
    async set(args) {
      await Promise.all([...listeners.values()].map((listener) => listener(args?.account || null)));
    },
    //* No browser wakes an app's background.ts, so nothing waits for a handler of it.
    left: async () => ({ left: {} }),
  },
});
