import { ACTION_META, ACTION_OWNER_META, STATE_DERIVED_META, STATE_INIT_META } from "akanjs/base";
import { isNativeApp } from "akanjs/client";
import { AbortSignals, type DynamicRecord, Logger, stateSetterName } from "akanjs/common";
import { ConstantRegistry } from "akanjs/constant";
import type { SerializedArg } from "akanjs/signal";
import { enableMapSet, produce } from "immer";
import type { EffectCallback, RefObject } from "react";
import { type AgentGate, useAgentGate, useScopePath } from "use-agentic";
import { showActionErrorMessage } from "./actionErrorMessage";
import { type ActionOwner, actionTagOf, tagAction } from "./actionTag";
import { useFormTools } from "./agentic/useFormTools";
import { type DraftFlushing, flushDraftsKey } from "./draftFlush";
import { DraftStore } from "./draftStore";
import { useEffect, useRef, useSyncExternalStore } from "./hooks";
import type { RootStoreCls } from "./rootStore";
import { sliceKeysOf } from "./sliceKeys";
import type { SliceActionKey, SliceActionRole, SliceStateRole } from "./sliceRole";
import type { DraftState, SliceStateKey } from "./state";
import {
  type ComputedMeta,
  type DraftMeta,
  evaluateInitializers,
  type SearchParamsState,
  type StateDerivedMeta,
} from "./stateBuilder";
import { StoreFacade } from "./storeFacade";
import type { StoreUseOptions } from "./types";

enableMapSet();

type StoreStateRecord = Record<string, unknown>;

const DRAFT_DEBOUNCE_MS = 400;
type StoreAction = (...args: unknown[]) => unknown;

export type ReactAPI = {
  useSyncExternalStore: <T>(
    subscribe: (onStoreChange: () => void) => () => void,
    getSnapshot: () => T,
    getServerSnapshot?: () => T,
  ) => T;
  useRef: <T>(initialValue: T) => { current: T };
  useEffect: (effect: EffectCallback, deps?: any[]) => void;
};

export class StoreInstance {
  #state: StoreStateRecord = {};
  // What the server rendered: initializers only, since nothing on the server ever calls `set`.
  #serverState: StoreStateRecord = {};
  #listeners = new Set<() => void>();
  #derivedMeta: StateDerivedMeta = { drafts: {}, persistSession: {}, search: {}, computed: {}, derivedKeys: new Set() };
  #computedByDep = new Map<string, string[]>();
  #computedOrder = new Map<string, number>();
  #draftByKey = new Map<string, DraftMeta>();
  #draftTimers = new Map<string, ReturnType<typeof setTimeout>>();
  #draftFlushBound = false;
  #actionMethods = new Map<string, StoreAction>();
  #formUses = new Set<string>();
  #builtSlices = new Map<string, { serialized: object; rootKeys: string[] }>();

  get = (): StoreStateRecord => this.#state;

  set = (stateOrUpdater: StoreStateRecord | ((state: StoreStateRecord) => void)) => {
    this.#assertNoDerivedMutation(stateOrUpdater);
    const prev = this.#state;
    const [next, changedKeys] =
      typeof stateOrUpdater === "function"
        ? StoreInstance.#produce(prev, stateOrUpdater)
        : this.#patch(prev, stateOrUpdater);
    this.#derive(next, changedKeys);
    this.#state = next;
    this.#syncPersistSession(next, changedKeys);
    this.#syncDrafts(prev, next, changedKeys);
    this.#notify();
  };

  static #produce(prev: StoreStateRecord, updater: (state: StoreStateRecord) => void) {
    const produced = produce(prev, updater);
    const changedKeys = new Set<string>();
    for (const key of Object.keys(produced)) if (!Object.is(produced[key], prev[key])) changedKeys.add(key);
    for (const key of Object.keys(prev)) if (!(key in produced)) changedKeys.add(key);
    return [{ ...produced }, changedKeys] as const;
  }

  #patch(prev: StoreStateRecord, patch: StoreStateRecord) {
    const next = { ...prev, ...patch };
    const changedKeys = new Set<string>();
    for (const key of Object.keys(patch)) {
      if (!Object.is(prev[key], patch[key])) changedKeys.add(key);
      const draft = this.#draftByKey.get(key);
      if (draft?.formKey !== key || draft.uploadingKey in patch) continue;
      const uploading = prev[draft.uploadingKey] as object | undefined;
      if (!uploading || !Object.keys(uploading).length) continue;
      next[draft.uploadingKey] = {};
      changedKeys.add(draft.uploadingKey);
    }
    return [next, changedKeys] as const;
  }

  #pick = (...fields: string[]) => {
    const ret = {} as StoreStateRecord;
    for (const field of fields) {
      const val = this.#state[field];
      if (val === null || val === undefined || val === "") throw new Error(`Field ${field} is not ready`);
      ret[field] = val;
    }
    return ret;
  };

  #ctx: Record<string, unknown> & DraftFlushing = {
    set: this.set,
    get: this.get,
    pick: this.#pick,
    [flushDraftsKey]: () => this.flushDrafts(),
  };

  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  sub: {
    (listener: (state: StoreStateRecord, prev: StoreStateRecord) => void): () => void;
    <U>(
      selector: (state: StoreStateRecord) => U,
      listener: (state: U, prev: U) => void,
      options?: { equalityFn?: (a: U, b: U) => boolean; fireImmediately?: boolean },
    ): () => void;
  } = ((...args: any[]) => {
    if (args.length === 1 && typeof args[0] === "function") {
      const listener = args[0] as (state: StoreStateRecord, prev: StoreStateRecord) => void;
      let prev = this.#state;
      const wrapped = () => {
        const next = this.#state;
        listener(next, prev);
        prev = next;
      };
      this.#listeners.add(wrapped);
      return () => {
        this.#listeners.delete(wrapped);
      };
    }
    const [selector, listener, options] = args as [
      (state: StoreStateRecord) => unknown,
      (state: unknown, prev: unknown) => void,
      { equalityFn?: (a: any, b: any) => boolean; fireImmediately?: boolean } | undefined,
    ];
    const equalityFn = options?.equalityFn ?? Object.is;
    let prev = selector(this.#state);
    const wrapped = () => {
      const next = selector(this.#state);
      if (!equalityFn(next, prev)) {
        const p = prev;
        prev = next;
        listener(next, p);
      }
    };
    this.#listeners.add(wrapped);
    if (options?.fireImmediately) listener(prev, prev);
    return () => {
      this.#listeners.delete(wrapped);
    };
  }) as any;

  sel = <U>(selector: (state: StoreStateRecord) => U, equals?: (a: U, b: U) => boolean) => {
    this.#useLiveSelector(selector);
    return this.#sel(selector, equals);
  };

  #sel = <U>(selector: (state: StoreStateRecord) => U, equals?: (a: U, b: U) => boolean) => {
    const eq = equals ?? Object.is;
    let serverSnapshot: { value: U } | null = null;
    return useSyncExternalStore(
      (onStoreChange: () => void) => {
        let prev = selector(this.#state);
        const listener = () => {
          const next = selector(this.#state);
          if (!eq(next, prev)) {
            prev = next;
            onStoreChange();
          }
        };
        return this.subscribe(listener);
      },
      () => selector(this.#state),
      // React hydrates each Suspense boundary in its own pass, after earlier boundaries' effects already wrote the store.
      () => {
        serverSnapshot ??= { value: selector(this.#serverState) };
        return serverSnapshot.value;
      },
    );
  };

  retainLive = (key: string, scopeKey = "", gate: AgentGate | null = null) => {
    const scopes = this.#liveKeys.get(key) ?? new Map<string, Map<AgentGate | null, number>>();
    const gates = scopes.get(scopeKey) ?? new Map<AgentGate | null, number>();
    gates.set(gate, (gates.get(gate) ?? 0) + 1);
    scopes.set(scopeKey, gates);
    this.#liveKeys.set(key, scopes);
  };

  releaseLive = (key: string, scopeKey = "", gate: AgentGate | null = null) => {
    const gates = this.#liveKeys.get(key)?.get(scopeKey);
    if (!gates) return;
    const count = gates.get(gate) ?? 0;
    if (count <= 1) gates.delete(gate);
    else gates.set(gate, count - 1);
    if (gates.size) return;
    const scopes = this.#liveKeys.get(key);
    scopes?.delete(scopeKey);
    if (!scopes?.size) this.#liveKeys.delete(key);
  };

  #useLive(key: string, count = true) {
    // Retention is tagged with the ambient agent scope, so a zone session sees only the keys its own subtree reads,
    // and with its gate, so a page kept mounted under the current one stops lending the screen its keys.
    const scopeKey = useScopePath().join(".");
    const gate = useAgentGate();
    useEffect(() => {
      if (!count) return;
      this.retainLive(key, scopeKey, gate);
      return () => {
        this.releaseLive(key, scopeKey, gate);
      };
    }, [key, count, scopeKey, gate]);
  }

  // Keys are learned by running the selector over a recording proxy, once at mount: retained must equal released.
  #useLiveSelector(selector: (state: StoreStateRecord) => unknown) {
    const scopeKey = useScopePath().join(".");
    const gate = useAgentGate();
    useEffect(() => {
      const keys = [...this.#touched(selector)];
      for (const key of keys) this.retainLive(key, scopeKey, gate);
      return () => {
        for (const key of keys) this.releaseLive(key, scopeKey, gate);
      };
    }, [scopeKey, gate]);
  }

  #touched(selector: (state: StoreStateRecord) => unknown) {
    const touched = new Set<string>();
    const proxy = new Proxy(this.#state, {
      get: (target, key) => {
        if (typeof key === "string") touched.add(key);
        return Reflect.get(target, key);
      },
    });
    try {
      selector(proxy as StoreStateRecord);
    } catch {
      // A selector that throws on the current state still counted every key it reached first.
    }
    return touched;
  }

  ref = <U>(selector: (state: StoreStateRecord) => U): RefObject<U> => {
    this.#useLiveSelector(selector);
    const ref = useRef(selector(this.get()));
    useEffect(
      () =>
        this.sub(selector, (val: U) => {
          ref.current = val;
        }),
      [],
    );
    return ref as RefObject<U>;
  };

  use: { [key: string]: (options?: StoreUseOptions) => unknown } = StoreFacade.guard("use", {});
  do: { [key: string]: StoreAction } = StoreFacade.guard("do", {});
  slice: { [key: string]: unknown } = StoreFacade.guard("slice", {});

  readonly #sliceActionRoles = new Map<string, SliceActionRole>();
  readonly #sliceStateRoles = new Map<string, SliceStateRole>();
  readonly #actionArity = new Map<string, number>();
  readonly #actionOwners = new Map<string, ActionOwner>();
  readonly #liveKeys = new Map<string, Map<string, Map<AgentGate | null, number>>>();
  readonly #generatedSetters = new Set<string>();

  /** How many mounted components read each state key right now. */
  get liveKeys(): ReadonlyMap<string, number> {
    return this.liveKeysIn("");
  }

  /** Live keys retained at `viewKey`'s scope or below, behind no gate or an active one; `""` is the whole screen. */
  liveKeysIn(viewKey: string): ReadonlyMap<string, number> {
    const keys = new Map<string, number>();
    for (const [key, scopes] of this.#liveKeys) {
      let total = 0;
      for (const [scopeKey, gates] of scopes) {
        if (viewKey && scopeKey !== viewKey && !scopeKey.startsWith(`${viewKey}.`)) continue;
        for (const [gate, count] of gates) if (gate?.active ?? true) total += count;
      }
      if (total > 0) keys.set(key, total);
    }
    return keys;
  }

  get actionOwners(): ReadonlyMap<string, ActionOwner> {
    return this.#actionOwners;
  }

  /** Each method's own `length`: `do[key]` is a rest-argument wrapper whose `length` is 0. */
  get actionArity(): ReadonlyMap<string, number> {
    return this.#actionArity;
  }

  get sliceActionRoles(): ReadonlyMap<string, SliceActionRole> {
    return this.#sliceActionRoles;
  }

  get sliceStateRoles(): ReadonlyMap<string, SliceStateRole> {
    return this.#sliceStateRoles;
  }

  /** `search()` and `computed()` keys; `set` throws on them. */
  get derivedKeys(): ReadonlySet<string> {
    return this.#derivedMeta.derivedKeys;
  }

  /** The generated `set<Key>` setters for plain state keys; their value is untyped. */
  get generatedSetters(): ReadonlySet<string> {
    return this.#generatedSetters;
  }

  constructor(store?: RootStoreCls) {
    if (store) this.addStore(store);
  }

  //? A lib's root is added once for itself and again inside every root merged above it, so what a root brings that an
  //? earlier one already brought is left as it stands: its initializers are not run, its accessors and slices not rebuilt.
  addStore(store: RootStoreCls) {
    const meta = store[STATE_DERIVED_META];
    this.#mergeDerivedMeta(meta);
    const initializers = store[STATE_INIT_META] ?? {};
    const stateKeys = Object.keys(initializers);
    const rootState = evaluateInitializers(
      Object.fromEntries(stateKeys.filter((key) => !this.#holds(key)).map((key) => [key, initializers[key]])),
    );
    const searchKeys = Object.keys(meta?.search ?? {});
    const computedKeys = Object.keys(meta?.computed ?? {});
    const rootKeys = { state: rootState, search: searchKeys, computed: computedKeys };
    this.#serverState = this.#withRootKeys(this.#serverState, rootKeys, { server: true, hydrate: false });
    const nextState = this.#withRootKeys(this.#state, rootKeys, {
      server: typeof window === "undefined",
      hydrate: true,
    });
    const hasNewStateKey = nextState !== this.#state;
    this.#state = nextState;
    for (const [key, owner] of Object.entries(store[ACTION_OWNER_META] ?? {})) this.#actionOwners.set(key, owner);
    const rebuilt = new Set<string>();
    this.#mergeActions(store[ACTION_META]);
    this.#extendAccessors([...stateKeys, ...searchKeys, ...computedKeys], store[ACTION_META], rebuilt);
    this.#buildSlices(store, rebuilt);
    if (hasNewStateKey) this.#notify();
    return this;
  }

  #holds(key: string) {
    return key in this.#state && key in this.#serverState;
  }

  #withRootKeys(
    state: StoreStateRecord,
    root: { state: StoreStateRecord; search: string[]; computed: string[] },
    { server, hydrate }: { server: boolean; hydrate: boolean },
  ) {
    const addedKeys = Object.keys(root.state).filter((key) => !(key in state));
    const searchKeys = root.search.filter((key) => !(key in state));
    const computedKeys = root.computed.filter((key) => !(key in state));
    if (!addedKeys.length && !searchKeys.length && !computedKeys.length) return state;
    const next = { ...state };
    for (const key of addedKeys) next[key] = root.state[key];
    if (hydrate) this.#hydratePersistSession(next, addedKeys);
    const changedKeys = new Set(addedKeys);
    for (const key of searchKeys) this.#writeSearch(next, key, changedKeys, server);
    for (const key of computedKeys) this.#writeComputed(next, key, changedKeys);
    return next;
  }

  static #formRefNameOf(key: string) {
    if (!key.endsWith("Form")) return null;
    const refName = key.slice(0, -"Form".length);
    return ConstantRegistry.database.has(refName) ? refName : null;
  }

  #mergeActions(actions: { [key: string]: StoreAction }) {
    for (const [k, method] of Object.entries(actions)) {
      if (this.#actionMethods.get(k) === method) continue;
      this.#actionMethods.set(k, method);
      this.#ctx[k] = (...args: unknown[]) => method.call(this.#ctx, ...args);
      this.#actionArity.set(k, method.length);
    }
  }

  //? `rebuilt` takes every `use` and `do` key this call made anew, for the slices that hand those on.
  #extendAccessors(keys: string[], actions: { [key: string]: StoreAction }, rebuilt: Set<string>) {
    for (const k of keys) {
      if (typeof this.#state[k] !== "function") {
        // Subscribing a `<model>Form` publishes its fill tool: the component that shows the form opts it in.
        const formRefName = StoreInstance.#formRefNameOf(k);
        //? Made again only for a key whose model was registered since: its form has tools to publish now.
        if (!StoreFacade.peek(this.use, k) || (formRefName && !this.#formUses.has(k))) {
          this.use[k] = formRefName
            ? (options?: StoreUseOptions) => {
                const publish = options?.agent !== false;
                this.#useLive(k, publish);
                useFormTools(publish ? formRefName : null, (action, value) => {
                  void (StoreFacade.peek(this.do, action) as ((value: unknown) => unknown) | undefined)?.(value);
                });
                return this.#sel((s) => s[k]);
              }
            : (options?: StoreUseOptions) => {
                this.#useLive(k, options?.agent !== false);
                return this.#sel((s) => s[k]);
              };
          if (formRefName) this.#formUses.add(k);
          rebuilt.add(k);
        }
        if (this.#derivedMeta.derivedKeys.has(k)) continue;
        const setKey = stateSetterName(k);
        // A declared action of the same name (`setPageOfX` is a slice action), from any root added so far, wins the key.
        if (setKey in this.#ctx) continue;
        if (!StoreFacade.isBuiltFrom(this.do, setKey, k)) {
          this.do[setKey] = StoreFacade.builtFrom(
            tagAction((value: unknown) => this.set({ [k]: value }), { action: setKey, state: k }),
            k,
          );
          rebuilt.add(setKey);
        }
        this.#actionArity.set(setKey, 1);
        this.#generatedSetters.add(setKey);
      }
    }
    for (const k of Object.keys(actions)) {
      if (StoreFacade.isBuiltFrom(this.do, k, actions[k])) continue;
      rebuilt.add(k);
      const dispatch = async (...args: unknown[]) => {
        Logger.verbose(`${k} action loading...`);
        const start = Date.now();
        try {
          await (this.#ctx[k] as StoreAction)(...args);
          Logger.verbose(`=> ${k} action dispatched (${Date.now() - start}ms)`);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          const silent = this.#actionOwners.get(k)?.silent === true;
          if (silent || AbortSignals.isAbortOf(error, args)) Logger.verbose(`${k} action failed silently: ${message}`);
          else {
            this.#showActionErrorMessage(k, error);
            Logger.error(`${k} action error return: ${message}`);
          }
          throw error;
        }
      };
      // Carried over, not rebuilt: a generated setter's tag holds the state path this wrapper cannot know.
      this.do[k] = StoreFacade.builtFrom(tagAction(dispatch, actionTagOf(actions[k]) ?? { action: k }), actions[k]);
    }
  }

  #showActionErrorMessage(actionKey: string, error: unknown) {
    const showMessage = this.#ctx.showMessage;
    if (typeof showMessage !== "function") return;
    showActionErrorMessage(error, (content) => {
      try {
        showMessage({ type: "error", key: actionKey, duration: 3, content });
      } catch (messageError) {
        Logger.warn(
          `Failed to show ${actionKey} action error message: ${
            messageError instanceof Error ? messageError.message : String(messageError)
          }`,
        );
      }
    });
  }

  #buildSlices(store: RootStoreCls, rebuilt: ReadonlySet<string>) {
    Object.entries(store.slice).forEach(([refName, sliceObj]) => {
      Object.entries(sliceObj).forEach(([suffix, serializedSlice]) => {
        //? A slice hands on the `use` and `do` of the root's keys as they were when it was built, so it stands until
        //? one of those is made again or another store's slice takes its name.
        const built = this.#builtSlices.get(`${refName} ${suffix}`);
        if (built?.serialized === serializedSlice && !built.rootKeys.some((key) => rebuilt.has(key))) return;
        this.#buildSlice(refName, suffix, serializedSlice);
      });
    });
  }

  #buildSlice(refName: string, suffix: string, serializedSlice: { args?: SerializedArg[] }) {
    const names = sliceKeysOf(refName);
    const { slice: sliceName, state: namesOfSliceState, action: namesOfSliceAction } = sliceKeysOf(refName, suffix);
    const targetSlice: {
      do: { [key: string]: (...args: any[]) => void };
      use: { [key: string]: () => any };
      get: () => any;
      sliceName: string;
      refName: string;
      argLength: number;
    } = {
      do: {},
      use: {},
      get: () => ({}),
      sliceName,
      refName,
      argLength: serializedSlice.args?.length ?? 0,
    };

    const args = serializedSlice.args ?? [];
    for (const key of Object.keys(namesOfSliceAction) as SliceActionKey[]) {
      const rootActionKey = namesOfSliceAction[key];
      if (!StoreFacade.peek(this.do, rootActionKey)) continue;
      targetSlice.do[names.action[key]] = this.do[rootActionKey];
      this.#sliceActionRoles.set(rootActionKey, { role: key, refName, sliceName, args });
    }

    for (const key of Object.keys(namesOfSliceState) as SliceStateKey[]) {
      const rootStateKey = namesOfSliceState[key];
      if (StoreFacade.peek(this.use, rootStateKey)) {
        targetSlice.use[names.state[key]] = this.use[rootStateKey];
        this.#sliceStateRoles.set(rootStateKey, { role: key, refName, sliceName });
      }
      const setRootKey = stateSetterName(rootStateKey);
      const setLocalKey = stateSetterName(names.state[key]);
      if (StoreFacade.peek(this.do, setRootKey)) targetSlice.do[setLocalKey] = this.do[setRootKey];
    }

    targetSlice.get = () => {
      const state = this.get();
      return Object.fromEntries(
        (Object.entries(namesOfSliceState) as [SliceStateKey, string][]).map(([key, value]) => [
          names.state[key],
          state[value],
        ]),
      );
    };

    (this.slice as unknown as DynamicRecord)[sliceName] = targetSlice;
    const stateKeys = Object.values(namesOfSliceState);
    this.#builtSlices.set(`${refName} ${suffix}`, {
      serialized: serializedSlice,
      rootKeys: [...Object.values(namesOfSliceAction), ...stateKeys, ...stateKeys.map((key) => stateSetterName(key))],
    });
  }

  #notify() {
    for (const listener of this.#listeners) listener();
  }

  #mergeDerivedMeta(meta?: StateDerivedMeta) {
    if (!meta) return;
    Object.assign(this.#derivedMeta.drafts, meta.drafts);
    Object.assign(this.#derivedMeta.persistSession, meta.persistSession);
    Object.assign(this.#derivedMeta.search, meta.search);
    for (const computed of Object.values(meta.computed)) this.#mergeComputed(computed);
    for (const key of meta.derivedKeys) this.#derivedMeta.derivedKeys.add(key);
    for (const draft of Object.values(meta.drafts)) {
      this.#draftByKey.set(draft.formKey, draft);
      this.#draftByKey.set(draft.draftKey, draft);
    }
  }

  #mergeComputed(computed: ComputedMeta) {
    const { key, deps } = computed;
    for (const dep of this.#derivedMeta.computed[key]?.deps ?? [])
      this.#computedByDep.set(
        dep,
        (this.#computedByDep.get(dep) ?? []).filter((dependent) => dependent !== key),
      );
    this.#derivedMeta.computed[key] = computed;
    if (!this.#computedOrder.has(key)) this.#computedOrder.set(key, this.#computedOrder.size);
    for (const dep of deps) this.#computedByDep.set(dep, [...(this.#computedByDep.get(dep) ?? []), key]);
  }

  #hydratePersistSession(state: StoreStateRecord, keys: string[]) {
    for (const key of keys) {
      if (!Object.hasOwn(this.#derivedMeta.persistSession, key)) continue;
      const meta = this.#derivedMeta.persistSession[key];
      const storage = this.#getStorage(meta.kind);
      if (!storage) continue;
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

  #syncPersistSession(next: StoreStateRecord, changedKeys: ReadonlySet<string>) {
    for (const key of changedKeys) {
      if (!Object.hasOwn(this.#derivedMeta.persistSession, key)) continue;
      const meta = this.#derivedMeta.persistSession[key];
      const storage = this.#getStorage(meta.kind);
      if (!storage) continue;
      try {
        storage.setItem(meta.storageKey, JSON.stringify(meta.serialize(next[key])));
      } catch (error) {
        Logger.warn(`Failed to persist ${meta.kind} state ${key}: ${String(error)}`);
      }
    }
  }

  // The debounce lives in the store, not a component, so an editor unmounting mid-window still lands its last write.
  #syncDrafts(prev: StoreStateRecord, next: StoreStateRecord, changedKeys: ReadonlySet<string>) {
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
      if (prevDraft && this.#draftTimers.has(meta.formKey) && !StoreInstance.#isSameOpening(prevDraft, draft)) {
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

  async #writeDraft(refName: string, formKey: string, draftKey: string, state = this.#state) {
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

  /** Writes every pending draft now, cancelling its debounce. */
  flushDrafts = () => {
    for (const [formKey, timer] of this.#draftTimers) {
      clearTimeout(timer);
      const meta = this.#derivedMeta.drafts[formKey];
      if (meta) void this.#writeDraft(meta.refName, meta.formKey, meta.draftKey);
    }
    this.#draftTimers.clear();
  };

  #armDraftFlush() {
    if (this.#draftFlushBound || typeof window === "undefined") return;
    this.#draftFlushBound = true;
    const onHide = () => {
      if (document.visibilityState === "hidden") this.flushDrafts();
    };
    // `pagehide` is the one a bfcache navigation and an iOS tab teardown both fire; `beforeunload` is not.
    window.addEventListener("pagehide", this.flushDrafts);
    document.addEventListener("visibilitychange", onHide);
    // iOS can suspend a webview without ever firing a page event, so the native lifecycle is the only warning.
    if (isNativeApp())
      void import("akanjs/client/native/app-state").then(({ appState }) =>
        appState.listen("change", ({ state }) => {
          if (state === "background") this.flushDrafts();
        }),
      );
  }

  #derive(state: StoreStateRecord, changedKeys: Set<string>, server = typeof window === "undefined") {
    const { search, computed } = this.#derivedMeta;
    const searchKeys = changedKeys.has("searchParams")
      ? Object.keys(search)
      : [...changedKeys].filter((key) => Object.hasOwn(search, key));
    for (const key of searchKeys) this.#writeSearch(state, key, changedKeys, server);
    const pending = new Set<string>();
    for (const key of changedKeys) {
      if (Object.hasOwn(computed, key)) pending.add(key);
      for (const dependent of this.#computedByDep.get(key) ?? []) pending.add(dependent);
    }
    while (pending.size) {
      const key = this.#firstDeclared(pending);
      pending.delete(key);
      if (!this.#writeComputed(state, key, changedKeys)) continue;
      for (const dependent of this.#computedByDep.get(key) ?? []) pending.add(dependent);
    }
  }

  #firstDeclared(keys: Set<string>) {
    const orderOf = (key: string) => this.#computedOrder.get(key) ?? 0;
    let first = keys.values().next().value as string;
    for (const key of keys) if (orderOf(key) < orderOf(first)) first = key;
    return first;
  }

  #writeSearch(state: StoreStateRecord, key: string, changedKeys: Set<string>, server: boolean) {
    const meta = this.#derivedMeta.search[key];
    const value = server ? meta.getDefault() : meta.parseSearch((state.searchParams ?? {}) as SearchParamsState);
    if (Object.is(state[key], value)) return;
    state[key] = value;
    changedKeys.add(key);
  }

  #writeComputed(state: StoreStateRecord, key: string, changedKeys: Set<string>) {
    const meta = this.#derivedMeta.computed[key];
    const value = meta.selector(...meta.deps.map((dep) => state[dep]));
    if (key in state && meta.equals(state[key], value)) return false;
    state[key] = value;
    changedKeys.add(key);
    return true;
  }

  #assertNoDerivedMutation(stateOrUpdater: unknown) {
    if (!stateOrUpdater || typeof stateOrUpdater === "function") return;
    for (const key of Object.keys(stateOrUpdater)) {
      if (this.#derivedMeta.derivedKeys.has(key)) throw new Error(`Cannot set derived state directly: ${key}`);
    }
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
