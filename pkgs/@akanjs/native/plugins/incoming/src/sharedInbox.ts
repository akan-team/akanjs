import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, watch, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { KeptItem } from "./desktopInbox.ts";
import type { SkippedPart } from "./index.ts";

interface StoredItem {
  at: number;
  title?: string;
  text?: string;
  url?: string;
  files: { file: string; name: string; mime: string }[];
  skipped: SkippedPart[];
}

const KEPT_MS = 7 * 24 * 60 * 60 * 1000;
//? The extension copies in a process of its own, so a tmp- folder is a leftover only once no copy can still be at it.
const COPIES_MS = 60 * 60 * 1000;

/** What a Mac's share extension leaves in the App Group, in the layout of ios/IncomingInbox.swift, which writes it. */
export class SharedInbox {
  readonly #root: string;

  constructor(appGroupDir: string) {
    this.#root = join(appGroupDir, "akan-native-inbox");
    mkdirSync(this.#root, { recursive: true, mode: 0o700 });
    this.#clean();
  }

  list(): KeptItem[] {
    const account = this.#mark();
    return this.#ids()
      .filter((id) => this.#mark(id) === account)
      .flatMap((id) => this.#read(id) ?? []);
  }

  done(id: string): boolean {
    if (!this.#ids().includes(id)) return false;
    rmSync(join(this.#root, id), { recursive: true, force: true });
    return true;
  }

  /** True when the list the page sees is another one now. */
  setAccount(account: string | null): boolean {
    const before = this.#mark();
    //? First: on a full disk the inbox is nobody's, not still that of the one before.
    if (before !== null && account !== before) rmSync(join(this.#root, "account"), { force: true });
    if (account === null) return before !== null;
    if (account !== before) this.#sign(account);
    const unclaimed = this.#ids().filter((id) => this.#mark(id) === null);
    for (const id of unclaimed) {
      this.#sign(account, id);
      writeFileSync(join(this.#root, id, "new"), ""); // its page may have led to the sign-in, so it opens again
    }
    return account !== before || unclaimed.length > 0;
  }

  takeArrived(): number {
    const account = this.#mark();
    return this.#ids().filter((id) => {
      if (this.#mark(id) !== account) return false;
      try {
        rmSync(join(this.#root, id, "new"));
        return true;
      } catch {
        return false;
      }
    }).length;
  }

  /** Calls `arrived` when an item came, and answers a function that looks at once. */
  watch(arrived: () => void): () => void {
    let known = this.#ids().join();
    const look = () => {
      const ids = this.#ids().join();
      if (ids === known) return;
      known = ids;
      arrived();
    };
    watch(this.#root, look)
      .on("error", (error) => console.warn("[akan-native] incoming: the shared folder is not watched", error))
      .unref();
    return look;
  }

  #clean() {
    const now = Date.now();
    for (const name of this.#folders()) {
      const changed = statSync(join(this.#root, name)).mtimeMs;
      const old = name.startsWith("tmp-")
        ? now - changed > COPIES_MS
        : now - (this.#read(name)?.at ?? changed) > KEPT_MS;
      if (old) rmSync(join(this.#root, name), { recursive: true, force: true });
    }
  }

  #folders(): string[] {
    try {
      return readdirSync(this.#root, { withFileTypes: true }).flatMap((entry) =>
        entry.isDirectory() ? [entry.name] : [],
      );
    } catch {
      return [];
    }
  }

  #ids() {
    return this.#folders().filter((name) => !name.startsWith("tmp-"));
  }

  /** Whose an item is; without an id, who is signed in. */
  #mark(id = ""): string | null {
    try {
      return readFileSync(join(this.#root, id, "account"), "utf8") || null;
    } catch {
      return null;
    }
  }

  #sign(account: string, id = "") {
    const file = join(this.#root, id, "account");
    writeFileSync(`${file}.next`, account, { mode: 0o600 });
    renameSync(`${file}.next`, file);
  }

  #read(id: string): KeptItem | null {
    try {
      const folder = join(this.#root, id);
      const { at, title, text, url, files, skipped } = JSON.parse(
        readFileSync(join(folder, "item.json"), "utf8"),
      ) as StoredItem;
      return {
        id,
        kind: "share",
        at,
        ...(title ? { title } : {}),
        ...(text ? { text } : {}),
        ...(url ? { url } : {}),
        files: files.map(({ file, name, mime }) => ({ path: join(folder, basename(file)), name, mime })),
        skipped,
      };
    } catch {
      return null;
    }
  }
}
