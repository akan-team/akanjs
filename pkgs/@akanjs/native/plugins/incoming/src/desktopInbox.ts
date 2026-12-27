import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { IncomingItem, SkippedPart } from "./index.ts";

export interface OpenedFile {
  path: string;
  name: string;
  mime: string;
  /** Its id in the documents plugin. */
  document?: string;
}

export interface OpenedItem {
  id: string;
  at: number;
  files: OpenedFile[];
  skipped: SkippedPart[];
}

/** An item with its files where they lie on this computer. */
export interface KeptItem extends Omit<IncomingItem, "files"> {
  files: OpenedFile[];
}

interface StoredItem extends OpenedItem {
  account?: string;
  /** Until the page heard of it. */
  new?: true;
}

const KEPT_MS = 7 * 24 * 60 * 60 * 1000;

/** The phones' inbox (android/IncomingInbox.kt) as one JSON file: it holds no copies. */
export class DesktopInbox {
  readonly #file: string;
  #account: string | null = null;
  #items: StoredItem[] = [];

  /** A debug build has the release app's id, so its inbox has a name of its own. */
  constructor(dir: string, dev: boolean) {
    this.#file = join(dir, dev ? "akan-native-inbox-debug.json" : "akan-native-inbox.json");
    if (!existsSync(this.#file)) return;
    try {
      const { account, items } = JSON.parse(readFileSync(this.#file, "utf8")) as {
        account?: string;
        items: StoredItem[];
      };
      this.#account = account ?? null;
      this.#items = items.filter(({ at }) => at > Date.now() - KEPT_MS);
    } catch (error) {
      console.warn(`[akan-native] ${this.#file} is unreadable, starting empty`, error);
    }
  }

  get account(): string | null {
    return this.#account;
  }

  list(): KeptItem[] {
    return this.#items
      .filter((item) => this.#isMine(item))
      .map(({ id, at, files, skipped }) => ({ id, kind: "open", at, files, skipped }));
  }

  /** `account`: who was signed in when the file came; when nobody was, it is for who is now, or signs in next. */
  add(item: OpenedItem, account: string | null) {
    const owner = account ?? this.#account;
    this.#items.push({ ...item, new: true, ...(owner ? { account: owner } : {}) });
    this.#save();
  }

  done(id: string): boolean {
    const left = this.#items.filter((item) => item.id !== id);
    if (left.length === this.#items.length) return false;
    this.#items = left;
    this.#save();
    return true;
  }

  /** True when the list the page sees is another one now. */
  setAccount(account: string | null): boolean {
    const unclaimed = account ? this.#items.filter((item) => !item.account) : [];
    if (account === this.#account && !unclaimed.length) return false;
    this.#account = account;
    for (const item of unclaimed) Object.assign(item, { account, new: true }); // its page may have led to the sign-in
    this.#save();
    return true;
  }

  takeArrived(): number {
    const arrived = this.#items.filter((item) => item.new && this.#isMine(item));
    for (const item of arrived) delete item.new;
    if (arrived.length) this.#save();
    return arrived.length;
  }

  #isMine({ account }: StoredItem) {
    return (account ?? null) === this.#account;
  }

  #save() {
    const next = `${this.#file}.next`;
    writeFileSync(
      next,
      JSON.stringify({ v: 1, ...(this.#account ? { account: this.#account } : {}), items: this.#items }),
      { mode: 0o600 },
    );
    renameSync(next, this.#file);
  }
}
