import { isNativeApp } from "akanjs/client";
import { Logger } from "akanjs/common";
import { DraftStore } from "./draftStore";
import type { DraftState } from "./state";
import type { DraftMeta, StateDerivedMeta } from "./stateBuilder";

type StoreStateRecord = Record<string, unknown>;

const DRAFT_DEBOUNCE_MS = 400;

/** What a store keeps in the browser between visits: its persisted and session state, and its form drafts. */
export class StorePersistence {
  #draftByKey = new Map<string, DraftMeta>();
  #draftTimers = new Map<string, ReturnType<typeof setTimeout>>();
  #draftFlushBound = false;
  #tabsFollowed = false;
  #isFollowing = false;

  constructor(
    private readonly meta: StateDerivedMeta,
    private readonly readState: () => StoreStateRecord,
    private readonly setState: (patch: StoreStateRecord) => void,
  ) {}

  addDraft(draft: DraftMeta) {
    this.#draftByKey.set(draft.formKey, draft);
    this.#draftByKey.set(draft.draftKey, draft);
  }

  /** The draft a form key or draft key belongs to. */
  draftOf(key: string) {
    return this.#draftByKey.get(key);
  }

  hydrate(state: StoreStateRecord, keys: string[]) {
    for (const key of keys) {
      if (!Object.hasOwn(this.meta.persistSession, key)) continue;
      const meta = this.meta.persistSession[key];
      const storage = this.#getStorage(meta.kind);
      if (!storage) continue;
      if (meta.kind === "persist") this.#followTabs();
      try {
        const raw = storage.getItem(meta.storageKey);
        if (raw === null) continue;
        state[key] = meta.parse(JSON.parse(raw));
      } catch (error) {
        Logger.warn(`Failed to hydrate ${meta.kind} state ${key}: ${String(error)}`);
        state[key] = meta.getDefault();
      }
    }
  }

  //? One storage key holds a whole value, so a tab that kept its old copy would write back every part another changed.
  #followTabs() {
    if (this.#tabsFollowed) return;
    this.#tabsFollowed = true;
    window.addEventListener("storage", (event) => {
      if (event.storageArea === this.#getStorage("persist")) this.#adopt(event.key);
    });
    //? A page in the back/forward cache is sent no event while it is away.
    window.addEventListener("pageshow", (event) => {
      if (event.persisted) this.#adopt(null);
    });
  }

  /** Takes what the browser keeps under `storageKey` now, or under every key for `null`, as `clear()` reports. */
  #adopt(storageKey: string | null) {
    const state = this.readState();
    const patch: StoreStateRecord = {};
    for (const [key, meta] of Object.entries(this.meta.persistSession)) {
      if (meta.kind !== "persist" || !(key in state)) continue;
      if (storageKey !== null && meta.storageKey !== storageKey) continue;
      try {
        const raw = this.#getStorage("persist")?.getItem(meta.storageKey) ?? null;
        const kept = raw === null ? meta.getDefault() : meta.parse(JSON.parse(raw));
        const isSame = JSON.stringify(meta.serialize(kept)) === JSON.stringify(meta.serialize(state[key]));
        if (!isSame) patch[key] = kept;
      } catch (error) {
        Logger.warn(`Failed to follow persist state ${key} of another tab: ${String(error)}`);
      }
    }
    if (!Object.keys(patch).length) return;
    this.#isFollowing = true;
    try {
      this.setState(patch);
    } finally {
      this.#isFollowing = false;
    }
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
        storage.setItem(meta.storageKey, JSON.stringify(meta.serialize(next[key])));
      } catch (error) {
        Logger.warn(`Failed to persist ${meta.kind} state ${key}: ${String(error)}`);
      }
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
      this.#armDraftFlush();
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
    if (!draft?.key || !form) return;
    try {
      const hash = DraftStore.formHash(refName, form);
      // Back at the opened value: a leftover record would offer to restore what is already on screen.
      if (hash === draft.baseHash) {
        await DraftStore.remove(draft.key);
        return;
      }
      await DraftStore.write(draft.key, {
        v: 1,
        savedAt: new Date().toISOString(),
        baseUpdatedAt: draft.baseUpdatedAt,
        form: DraftStore.encodeForm(refName, form),
      });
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

  #armDraftFlush() {
    if (this.#draftFlushBound || typeof window === "undefined") return;
    this.#draftFlushBound = true;
    const onHide = () => {
      if (document.visibilityState === "hidden") this.flush();
    };
    // `pagehide` is the one a bfcache navigation and an iOS tab teardown both fire; `beforeunload` is not.
    window.addEventListener("pagehide", this.flush);
    document.addEventListener("visibilitychange", onHide);
    // iOS can suspend a webview without ever firing a page event, so the native lifecycle is the only warning.
    if (isNativeApp())
      void import("akanjs/client/native/app-state").then(({ appState }) =>
        appState.listen("change", ({ state }) => {
          if (state === "background") this.flush();
        }),
      );
  }

  #getStorage(kind: "persist" | "session") {
    if (typeof window === "undefined") return null;
    try {
      return kind === "persist" ? window.localStorage : window.sessionStorage;
    } catch {
      return null;
    }
  }
}
