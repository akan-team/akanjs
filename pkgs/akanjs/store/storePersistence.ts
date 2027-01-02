import { Logger } from "akanjs/common";
import { pageStorage } from "../common/pageStorage";
import { DraftStore } from "./draftStore";
import { draftRecordOf, isUntyped, sharedOffer } from "./formDrafts";
import { HeldForms } from "./heldForms";
import { keepOlder } from "./olderDraft";
import type { OpenedForm } from "./openedForm";
import { PageLeave } from "./pageLeave";
import type { DraftState } from "./state";
import type { DraftMeta, PersistSessionMeta, StateDerivedMeta } from "./stateBuilder";
import { tabKeyOf } from "./tabKey";
import type { SetGet } from "./types";

type StoreStateRecord = Record<string, unknown>;

const DRAFT_DEBOUNCE_MS = 400;

/** What a store keeps in the browser between visits: its persisted and session state, and its form drafts. */
export class StorePersistence {
  /** By form key; an action opens and closes them, and a store's whole-form `set` is told to the one it lands on. */
  readonly openedForms = new Map<string, OpenedForm>();
  readonly forms: HeldForms;
  #draftByKey = new Map<string, DraftMeta>();
  #draftTimers = new Map<string, ReturnType<typeof setTimeout>>();
  #tabsFollowed = false;
  #isFollowing = false;

  constructor(
    private readonly meta: StateDerivedMeta,
    private readonly readState: () => StoreStateRecord,
    private readonly store: Pick<SetGet, "get" | "set">,
  ) {
    this.forms = new HeldForms(store, this);
  }

  addDraft(draft: DraftMeta) {
    this.#draftByKey.set(draft.formKey, draft);
    this.#draftByKey.set(draft.draftKey, draft);
    this.#draftByKey.set(draft.uploadingKey, draft);
  }

  /** The draft that a form, its draft slot or its upload slot belongs to. */
  draftOf(key: string) {
    return this.#draftByKey.get(key);
  }

  hydrate(state: StoreStateRecord, keys: string[]) {
    for (const key of keys) {
      if (!Object.hasOwn(this.meta.persistSession, key)) continue;
      const meta = this.meta.persistSession[key];
      const storage = this.#getStorage(meta.kind);
      if (!storage) continue;
      try {
        const raw = meta.kind === "persist" ? this.#readShared(storage, meta) : storage.getItem(meta.storageKey);
        if (raw === null) continue;
        state[key] = meta.parse(JSON.parse(raw));
      } catch (error) {
        Logger.warn(`Failed to hydrate ${meta.kind} state ${key}: ${String(error)}`);
        state[key] = meta.getDefault();
      }
    }
  }

  #readShared(storage: Storage, { storageKey }: PersistSessionMeta) {
    this.#followTabs();
    const shared = storage.getItem(storageKey);
    const own = storage.getItem(tabKeyOf(storageKey));
    const tail = storageKey.replace(/.*?\.persist/, "");
    if (own ?? (shared === null && Object.keys(storage).some((key) => key.endsWith(tail)))) void this.#carry();
    return own ?? shared;
  }

  //? Loaded for a key a release before 4.0.1 left, until this tab has a value all tabs share.
  async #carry() {
    const { carryTabKeys } = await import("./persistedTabs");
    for (const storageKey of carryTabKeys(this.meta)) await this.#adopt(storageKey);
  }

  //? One storage key holds a whole value, so a tab that kept its old copy would write back every part another changed.
  #followTabs() {
    if (this.#tabsFollowed) return;
    this.#tabsFollowed = true;
    const hear = (event: StorageEvent | PageTransitionEvent) => {
      //? A page in the back/forward cache is sent no storage event while it is away.
      if ("persisted" in event) return event.persisted && this.#adopt(null);
      //? The first value of a key may be one another tab carried over, which changes nothing here.
      if (event.storageArea === this.#getStorage("persist")) void this.#adopt(event.key, event.oldValue !== null);
    };
    window.addEventListener("storage", hear);
    window.addEventListener("pageshow", hear);
  }

  //? Loaded when another tab first writes: most pages close without one.
  async #adopt(storageKey: string | null, isChanged?: boolean) {
    const { keptPatchOf } = await import("./persistedTabs");
    const patch = keptPatchOf(this.meta, this.readState(), storageKey, isChanged);
    if (!patch) return;
    this.#isFollowing = true;
    this.store.set(patch);
  }

  save(next: StoreStateRecord, changedKeys: ReadonlySet<string>) {
    //? Cleared here, not after the set: a listener it notifies may set a state of its own, which is saved.
    if (this.#isFollowing) {
      this.#isFollowing = false;
      return;
    }
    for (const key of changedKeys) {
      if (!Object.hasOwn(this.meta.persistSession, key)) continue;
      const meta = this.meta.persistSession[key];
      const storage = this.#getStorage(meta.kind);
      if (!storage) continue;
      try {
        this.#write(storage, meta, JSON.stringify(meta.serialize(next[key])));
      } catch (error) {
        Logger.warn(`Failed to persist ${meta.kind} state ${key}: ${String(error)}`);
      }
    }
  }

  #write(storage: Storage, { kind, storageKey }: PersistSessionMeta, raw: string) {
    const tabKey = tabKeyOf(storageKey);
    try {
      storage.setItem(storageKey, raw);
      if (kind === "persist") storage.removeItem(tabKey);
    } catch (error) {
      //? Full storage takes no new key, but a value in the place this tab already has.
      if (storage.getItem(tabKey) === null) throw error;
      storage.setItem(tabKey, raw);
    }
  }

  // The debounce lives beside the store, not in a component, so an editor unmounting mid-window still lands its last write.
  syncDrafts(prev: StoreStateRecord, next: StoreStateRecord, changedKeys: ReadonlySet<string>) {
    if (typeof window === "undefined") return;
    const metas = new Set<DraftMeta>();
    for (const key of changedKeys) {
      const meta = this.#draftByKey.get(key);
      if (meta) metas.add(meta);
    }
    for (const meta of metas) {
      const draft = next[meta.draftKey] as DraftState | null;
      if (!draft?.key) {
        this.#cancelDraftTimer(meta.formKey);
        continue;
      }
      const prevDraft = prev[meta.draftKey] as DraftState | null;
      if (prevDraft && this.#draftTimers.has(meta.formKey) && !StorePersistence.#isSameOpening(prevDraft, draft)) {
        this.#cancelDraftTimer(meta.formKey);
        void this.#writeDraft(meta.refName, meta.formKey, meta.draftKey, prev);
      }
      if (Object.is(prev[meta.formKey], next[meta.formKey])) continue;
      // A `set` that also moves the draft slot (open, apply, restore, discard) is not typing, so it schedules nothing.
      if (!Object.is(prev[meta.draftKey], next[meta.draftKey])) continue;
      PageLeave.on(this.flush);
      this.#cancelDraftTimer(meta.formKey);
      this.#draftTimers.set(
        meta.formKey,
        setTimeout(() => {
          this.#draftTimers.delete(meta.formKey);
          void this.#writeDraft(meta.refName, meta.formKey, meta.draftKey);
        }, DRAFT_DEBOUNCE_MS),
      );
    }
  }

  // Not object identity: apply, restore and discard replace the slot within one opening.
  static #isSameOpening(a: DraftState, b: DraftState) {
    return a.key === b.key && a.baseHash === b.baseHash && a.baseUpdatedAt === b.baseUpdatedAt;
  }

  #cancelDraftTimer(formKey: string) {
    const timer = this.#draftTimers.get(formKey);
    if (!timer) return;
    clearTimeout(timer);
    this.#draftTimers.delete(formKey);
  }

  async #writeDraft(refName: string, formKey: string, draftKey: string, state = this.readState()) {
    const draft = state[draftKey] as DraftState | null;
    const form = state[formKey] as object | null;
    const opened = this.openedForms.get(formKey);
    if (!draft?.key || !form || opened?.isOfAnother) return;
    try {
      keepOlder(opened);
      // Back at the opened value: a leftover record would offer to restore what is already on screen.
      if (!sharedOffer(draft, opened) && isUntyped(refName, draft, form, opened)) {
        await DraftStore.removeOwn(draft);
        return;
      }
      await DraftStore.write(draft.key, draftRecordOf(refName, draft, form, opened));
    } catch (error) {
      Logger.warn(`Failed to save the ${refName} form draft: ${String(error)}`);
    }
  }

  flush = () => {
    for (const [formKey, timer] of this.#draftTimers) {
      clearTimeout(timer);
      const meta = this.meta.drafts[formKey];
      if (meta) void this.#writeDraft(meta.refName, meta.formKey, meta.draftKey);
    }
    this.#draftTimers.clear();
  };

  #getStorage(kind: "persist" | "session") {
    return pageStorage(kind === "persist" ? "localStorage" : "sessionStorage");
  }
}
