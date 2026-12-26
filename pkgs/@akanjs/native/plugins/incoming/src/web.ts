import { AkanNativeError, defineWebPlugin } from "../../../packages/core/src/index.ts";
import { hearsAccount } from "../../account/src/web.ts";
import type { IncomingApi, IncomingEvents, IncomingItem } from "./index.ts";
import { OpenedFiles } from "./openedFiles.ts";
import { isWebAddress, splitSharedText } from "./sharedText.ts";

/** @internal Where the page akanjs answers an installed web app's share with leaves it: a JSON list of `StoredShare`. */
export const INCOMING_STORAGE_KEY = "akan:incoming";
const KEPT_MS = 7 * 24 * 60 * 60 * 1000;

interface StoredShare {
  id: string;
  at: number;
  title?: string;
  text?: string;
  url?: string;
  account?: string;
}

let account: string | null = null;
const listeners = new Set<(data: Record<string, never>) => void>();
const changed = () => {
  for (const emit of listeners) emit({});
};
const opened = new OpenedFiles(changed);

const isStoredShare = (value: unknown): value is StoredShare => {
  if (!value || typeof value !== "object") return false;
  const { id, at } = value as Partial<StoredShare>;
  return typeof id === "string" && typeof at === "number";
};

const read = (): StoredShare[] => {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(INCOMING_STORAGE_KEY) ?? "[]");
    return Array.isArray(stored) ? stored.filter(isStoredShare).filter(({ at }) => at > Date.now() - KEPT_MS) : [];
  } catch {
    return [];
  }
};

const write = (shares: StoredShare[]) => {
  try {
    if (shares.length) window.localStorage.setItem(INCOMING_STORAGE_KEY, JSON.stringify(shares));
    else window.localStorage.removeItem(INCOMING_STORAGE_KEY);
  } catch (error) {
    throw new AkanNativeError("INTERNAL", `could not store the shared items: ${String(error)}`, { cause: error });
  }
};

const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : undefined);

//? Chrome on Android hands a shared address over as `text`, and leaves `url` empty.
const itemOf = (share: StoredShare): IncomingItem => {
  const [title, shared, address] = [text(share.title), text(share.text), text(share.url)];
  const words =
    address && isWebAddress(address)
      ? { text: shared, url: address }
      : splitSharedText([shared, address].filter((part) => part !== undefined).join("\n"));
  return {
    id: share.id,
    kind: "share",
    at: share.at,
    ...(title ? { title } : {}),
    ...(words.text ? { text: words.text } : {}),
    ...(words.url ? { url: words.url } : {}),
    files: [],
    skipped: [],
  };
};

hearsAccount("incoming", async (next) => {
  const before = account;
  account = next; // before any wait: a later call must win
  const shares = read();
  const unclaimed = next === null ? [] : shares.filter((share) => share.account === undefined);
  if (unclaimed.length && next !== null) {
    for (const share of unclaimed) share.account = next;
    write(shares);
  }
  const claimed = next !== null && (await opened.claim(next));
  if (next !== before || unclaimed.length || claimed) changed();
});

export const web = defineWebPlugin<IncomingApi, IncomingEvents>({
  methods: {
    async list() {
      opened.watch(() => account);
      const shared = read().filter((share) => (share.account ?? null) === account);
      const items = [...shared.map(itemOf), ...(await opened.list(account))];
      return { items: items.sort((a, b) => a.at - b.at), receiving: opened.receiving };
    },
    async done(args) {
      if (typeof args?.id !== "string" || !args.id)
        throw new AkanNativeError("INVALID_ARGS", "id must be the id of an item");
      const shares = read();
      const left = shares.filter(({ id }) => id !== args.id);
      if (left.length !== shares.length) write(left);
      else if (!(await opened.done(args.id))) return;
      changed();
    },
    //* A browser opens the address the manifest names, so there is no page to open for an item.
    takeArrived: async () => ({ count: 0 }),
  },
  events: {
    changed: (emit) => {
      const onStorage = (event: StorageEvent) => {
        if (event.key === INCOMING_STORAGE_KEY || event.key === null) emit({});
      };
      listeners.add(emit);
      window.addEventListener("storage", onStorage);
      return () => {
        listeners.delete(emit);
        window.removeEventListener("storage", onStorage);
      };
    },
  },
});
