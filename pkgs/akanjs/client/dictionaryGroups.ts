import { ClientRuntimeError } from "./clientRuntimeError";
import { DictionaryAsset } from "./dictionaryAsset";
import { importDictionaryModule } from "./dictionaryModule";
import { dictionaryTextGroupOf } from "./dictionaryTextGroup";
import { TranslatorState } from "./translatorState";

interface GroupTable {
  files: string[];
  default: Record<string, number>;
}

interface GroupWait {
  load: Promise<boolean>;
  //? Set by a render that showed the key: once the group merges, the page renders again to show its text.
  rendered: boolean;
  failedAt?: number;
  //? The group's file was looked for and no build holds one, so the key is one no dictionary holds.
  absent?: boolean;
  //? Its file failed to load, now or at an earlier try.
  failed?: boolean;
}

interface DictionaryGroupsState {
  tables: Map<string, Promise<GroupTable>>;
  waits: Map<string, GroupWait>;
  reported: Set<string>;
  listeners: Set<() => void>;
}

const dictionaryGroupsStateKey = "__AKAN_DICTIONARY_GROUPS__";

//? The net under a route's files: a key of a group the build did not count for the route loads that group's file.
export class DictionaryGroups {
  static #state(): DictionaryGroupsState {
    const globalScope = globalThis as typeof globalThis & { [dictionaryGroupsStateKey]?: DictionaryGroupsState };
    globalScope[dictionaryGroupsStateKey] ??= {
      tables: new Map(),
      waits: new Map(),
      reported: new Set(),
      listeners: new Set(),
    };
    return globalScope[dictionaryGroupsStateKey];
  }

  static install(): void {
    TranslatorState.get().groups ??= { pending: DictionaryGroups.pending, missed: DictionaryGroups.missed };
  }

  //? `null` when there is nothing to load: the group is merged, the locale holds a page file, or no table was built.
  static pending(lang: string, key: string): Promise<boolean> | null {
    return DictionaryGroups.#wait(lang, key)?.load ?? null;
  }

  static missed(lang: string, key: string): string | undefined {
    if (typeof window === "undefined") return undefined;
    const wait = DictionaryGroups.#wait(lang, key);
    if (!wait) return undefined;
    wait.rendered = true;
    if (process.env.NODE_ENV !== "production") {
      const group = dictionaryTextGroupOf(key);
      const { reported } = DictionaryGroups.#state();
      const fault = new ClientRuntimeError(
        "dictionaryLate",
        `[dictionary] "${key}" was shown on a route whose dictionary files leave out "${group}": its file loads late. The group was not counted for this route in its last build: a key of it added to a client file since is counted when the route builds again, and a key the build can read names the group.`,
      );
      if (!reported.has(group)) void wait.load.then((merged) => merged && console.error(fault));
      reported.add(group);
    }
    if (wait.absent || !dictionaryTextGroupOf(key).includes("#")) return undefined;
    return wait.failed && !key.endsWith(".desc") ? "base.error.requestFailed" : "";
  }

  static onMerged(listener: () => void): () => void {
    const { listeners } = DictionaryGroups.#state();
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  static #wait(lang: string, key: string): GroupWait | null {
    const group = dictionaryTextGroupOf(key);
    const translator = TranslatorState.get();
    const table = translator.tableByLang.get(lang);
    if (!group || !table || DictionaryAsset.holdsGroup(lang, group) || DictionaryAsset.holdsEveryGroup(lang))
      return null;
    const { waits } = DictionaryGroups.#state();
    const id = `${table} ${group}`;
    const known = waits.get(id);
    if (known && (known.failedAt === undefined || known.failedAt === translator.loadSeq)) return known;
    const wait: GroupWait = { load: Promise.resolve(false), rendered: false, failed: known?.failed };
    const isKind = group.includes("#");
    wait.load = DictionaryGroups.#load(table, group).then(
      (merged) => {
        wait.absent = !DictionaryAsset.holdsGroup(lang, group);
        if (wait.rendered && (merged || isKind)) DictionaryGroups.#redraw();
        return merged;
      },
      (error: unknown) => {
        wait.failedAt = TranslatorState.get().loadSeq;
        console.error(`[DictionaryGroups] "${group}" failed to load: ${String(error)}`);
        //? Drawn again for the first failure only: that draw asks for the file again.
        if (wait.rendered && isKind && !wait.failed) DictionaryGroups.#redraw();
        wait.failed = true;
        return false;
      },
    );
    waits.set(id, wait);
    return wait;
  }

  static #redraw() {
    for (const listener of DictionaryGroups.#state().listeners) listener();
  }

  //? A name no group holds (a text passed to `l` as is) resolves `false` once the table is in.
  static async #load(table: string, group: string): Promise<boolean> {
    const { files, default: fileOf } = await DictionaryGroups.#table(table);
    //? A table with no such group: the module has no such text, or an older build's server cut its files by module.
    const idx = fileOf[group] ?? fileOf[group.split("#", 1)[0] ?? ""];
    const url = idx === undefined ? undefined : files[idx];
    return url ? DictionaryAsset.add(url) : false;
  }

  static #table(url: string): Promise<GroupTable> {
    const { tables } = DictionaryGroups.#state();
    const known = tables.get(url);
    if (known) return known;
    const loading = importDictionaryModule<GroupTable>(url).catch((error: unknown) => {
      tables.delete(url);
      throw error;
    });
    tables.set(url, loading);
    return loading;
  }
}
