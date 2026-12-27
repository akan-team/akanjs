import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isAppPath } from "../../../packages/core/src/shortcuts.ts";
import type { Shortcut } from "./index.ts";

export const shortcutRefusal = (shortcuts: unknown): string | null => {
  if (!Array.isArray(shortcuts)) return "shortcuts must be a list";
  const ids = new Set<string>();
  for (const { id, title, url } of shortcuts as Partial<Shortcut>[]) {
    if (typeof id !== "string" || !id || ids.has(id)) return "each shortcut needs an id of its own";
    if (typeof title !== "string" || !title.trim()) return `shortcut ${JSON.stringify(id)} needs a title`;
    if (!isAppPath(url))
      return `the url of shortcut ${JSON.stringify(id)} must be a page of the app, such as "/chat/42"`;
    ids.add(id);
  }
  return null;
};

/** What the page set, for the next start: the system keeps no page with an entry of its list. */
export class KeptShortcuts {
  readonly #file: string;
  #shortcuts: readonly Shortcut[] = [];

  /** A debug build has the release app's id, so its file has a name of its own. */
  constructor(dir: string, dev: boolean) {
    this.#file = join(dir, dev ? "akan-native-shortcuts-debug.json" : "akan-native-shortcuts.json");
    if (!existsSync(this.#file)) return;
    try {
      const { shortcuts } = JSON.parse(readFileSync(this.#file, "utf8")) as { shortcuts: Shortcut[] };
      const refused = shortcutRefusal(shortcuts);
      if (refused) throw new Error(refused);
      this.#shortcuts = shortcuts;
    } catch (error) {
      console.warn(`[akan-native] ${this.#file} is unreadable, starting empty`, error);
    }
  }

  list(): readonly Shortcut[] {
    return this.#shortcuts;
  }

  set(shortcuts: readonly Shortcut[]): void {
    if (shortcuts.length === 0) {
      this.#shortcuts = [];
      //? A full disk still deletes: an empty list written there would leave the last person's.
      return rmSync(this.#file, { force: true });
    }
    const kept = shortcuts.map(({ id, title, url }) => ({ id, title, url }));
    const next = `${this.#file}.next`;
    writeFileSync(next, JSON.stringify({ v: 1, shortcuts: kept }), { mode: 0o600 });
    renameSync(next, this.#file);
    this.#shortcuts = kept;
  }
}
