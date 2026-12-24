import { ACTION_META, ACTION_OWNER_META, STATE_DERIVED_META, STATE_INIT_META } from "akanjs/base";
import { type DynamicRecord, stateSetterName } from "akanjs/common";
import { ConstantRegistry } from "akanjs/constant";
import type { SerializedArg, SerializedSlice } from "akanjs/signal";
import { enableMapSet, produce } from "immer";
import type { EffectCallback, RefObject } from "react";
import { type AgentGate, useAgentGate, useScopePath } from "use-agentic";
import { type ActionOwner, actionTagOf, tagAction } from "./actionTag";
import { useFormTools } from "./agentic/useFormTools";
import { type DraftFlushing, flushDraftsKey } from "./draftFlush";
import { useEffect, useRef, useSyncExternalStore } from "./hooks";
import type { RootStoreCls } from "./rootStore";
import { sliceKeysOf } from "./sliceKeys";
import type { SliceActionKey, SliceActionRole, SliceStateRole } from "./sliceRole";
import type { SliceStateKey } from "./state";
import { type ComputedMeta, evaluateInitializers, type SearchParamsState, type StateDerivedMeta } from "./stateBuilder";
import type { StoreCls } from "./store";
import { StoreBuilt } from "./storeBuilt";
import { type StoreAction, StoreDispatch } from "./storeDispatch";
import { StoreFacade } from "./storeFacade";
import { type StoreLayer, StoreLayers } from "./storeLayers";
import { StorePersistence } from "./storePersistence";
import { StoreStateError } from "./storeStateError";
import type { StoreUseOptions } from "./types";
import { WaitingModels } from "./waitingModels";

enableMapSet();

type StoreStateRecord = Record<string, unknown>;
type Slices = { [refName: string]: { [suffix: string]: SerializedSlice } };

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
  readonly #waiting = new WaitingModels((stores) => {
    for (const store of stores) this.#generate(store);
  });
  /** The first values of models generated since the start, for a state handed out before them. */
  readonly #late: StoreStateRecord = {};
  #view: { state: StoreStateRecord; view: StoreStateRecord } | null = null;
  #listeners = new Set<() => void>();
  #derivedMeta: StateDerivedMeta = { drafts: {}, persistSession: {}, search: {}, computed: {}, derivedKeys: new Set() };
  #computedByDep = new Map<string, string[]>();
  #computedOrder = new Map<string, number>();
  readonly #persistence = new StorePersistence(
    this.#derivedMeta,
    () => this.#state,
    (patch) => this.set(patch),
  );
  readonly #built = new StoreBuilt();

  get = (): StoreStateRecord => {
    if (!this.#waiting.size) return this.#state;
    if (this.#view?.state !== this.#state) this.#view = { state: this.#state, view: this.#viewOf(this.#state) };
    return this.#view.view;
  };

  //? A model's keys come into a state when one of them is first read, here or in a state kept from before.
  #viewOf(state: StoreStateRecord): StoreStateRecord {
    const fill = (key: PropertyKey) => {
      if (key in state) return;
      this.#waiting.reach(key);
      if (!(key in state) && Object.hasOwn(this.#late, key)) state[key as string] = this.#late[key as string];
    };
    return new Proxy(state, {
      get: (_, key) => {
        fill(key);
        return Reflect.get(state, key);
      },
      set: (_, key, value) => {
        fill(key);
        return Reflect.set(state, key, value);
      },
      has: (_, key) => {
        fill(key);
        return key in state;
      },
      ownKeys: () => {
        this.#waiting.reachAll();
        for (const key of Object.keys(this.#late)) fill(key);
        return Reflect.ownKeys(state);
      },
    });
  }

  //? What `use`, `do`, `slice` and an action's `this` answer for a name they do not hold yet.
  #reaching<T extends object>(): T {
    const holder = Object.create(
      new Proxy(Object.prototype, {
        get: (target, key) => (this.#waiting.reach(key) ? holder[key] : Reflect.get(target, key)),
        has: (target, key) => (this.#waiting.reach(key) ? key in holder : key in target),
      }),
    ) as T & Record<PropertyKey, unknown>;
    return holder;
  }

  set = (stateOrUpdater: StoreStateRecord | ((state: StoreStateRecord) => void)) => {
    this.#assertNoDerivedMutation(stateOrUpdater);
    if (typeof stateOrUpdater !== "function")
      for (const key of Object.keys(stateOrUpdater)) if (!(key in this.#state)) this.#waiting.reach(key);
    const prev = this.#state;
    const [next, changedKeys] =
      typeof stateOrUpdater === "function" ? this.#produce(prev, stateOrUpdater) : this.#patch(prev, stateOrUpdater);
    this.#derive(next, changedKeys);
    this.#state = next;
    this.#persistence.save(next, changedKeys);
    this.#persistence.syncDrafts(prev, next, changedKeys);
    this.#notify();
  };

  #produce(prev: StoreStateRecord, updater: (state: StoreStateRecord) => void) {
    const produced = produce(prev, (draft) => updater(this.#waiting.size ? this.#viewOf(draft) : draft));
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
      const draft = this.#persistence.draftOf(key);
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
      const val = this.get()[field];
      if (val === null || val === undefined || val === "")
        throw new StoreStateError("fieldNotReady", `Field ${field} is not ready`);
      ret[field] = val;
    }
    return ret;
  };

  #ctx = Object.assign(this.#reaching<Record<string, unknown> & DraftFlushing>(), {
    set: this.set,
    get: this.get,
    pick: this.#pick,
    [flushDraftsKey]: () => this.flushDrafts(),
  });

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
      let prev = this.get();
      const wrapped = () => {
        const next = this.get();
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
    let prev = selector(this.get());
    const wrapped = () => {
      const next = selector(this.get());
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
    const kept = useRef<{ value: U } | null>(null);
    //? React compares snapshots with Object.is and re-renders on any difference, so a selection `eq` to the kept one
    //? hands back the kept reference; the selector is this render's own, so the memo lives no longer than the render.
    const selectionOf = (stateOf: () => StoreStateRecord) => {
      let memo: { state: StoreStateRecord; value: U } | null = null;
      return () => {
        const state = stateOf();
        if (memo?.state === state) return memo.value;
        const next = selector(state);
        const value = kept.current && eq(kept.current.value, next) ? kept.current.value : next;
        kept.current = { value };
        memo = { state, value };
        return value;
      };
    };
    return useSyncExternalStore(
      this.subscribe,
      selectionOf(this.get),
      // React hydrates each Suspense boundary in its own pass, after earlier boundaries' effects already wrote the store.
      selectionOf(() => this.#viewOf(this.#serverState)),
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
    const proxy = new Proxy(this.get(), {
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

  use: { [key: string]: (options?: StoreUseOptions) => unknown } = StoreFacade.guard("use", this.#reaching());
  do: { [key: string]: StoreAction } = StoreFacade.guard("do", this.#reaching());
  slice: { [key: string]: unknown } = StoreFacade.guard("slice", this.#reaching());

  readonly #sliceActionRoles = new Map<string, SliceActionRole>();
  readonly #sliceStateRoles = new Map<string, SliceStateRole>();
  readonly #actionArity = new Map<string, number>();
  readonly #actionOwners = new Map<string, ActionOwner>();
  readonly #dispatch = new StoreDispatch(this.#ctx, this.#actionOwners);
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
    const parts = StoreLayers.partsOf(store);
    const now = this.#waiting.admit(parts, () => [...Object.keys(this.do), ...Object.keys(this.#state)]);
    const layer = StoreLayers.merge(
      ...parts.map((part) => {
        const layers = StoreLayers.of(part);
        return (now.has(part) ? layers.settled() : layers).own;
      }),
    );
    const initializers = layer[STATE_INIT_META];
    const stateKeys = Object.keys(initializers);
    const rootState = evaluateInitializers(
      Object.fromEntries(
        stateKeys
          .filter((key) => !(key in this.#state && key in this.#serverState))
          .map((key) => [key, initializers[key]]),
      ),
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
    const slices = Object.entries(store.slice).filter(([refName]) => !this.#waiting.has(refName));
    this.#extend([...stateKeys, ...searchKeys, ...computedKeys], layer, Object.fromEntries(slices));
    if (hasNewStateKey) this.#notify();
    return this;
  }

  #extend(stateKeys: string[], layer: Pick<StoreLayer, typeof ACTION_META | typeof ACTION_OWNER_META>, slices: Slices) {
    const { [ACTION_META]: actions, [ACTION_OWNER_META]: owners } = layer;
    const rebuilt = new Set<string>();
    this.#mergeActions(actions);
    for (const [key, owner] of Object.entries(owners))
      if (this.#built.runs(key, actions[key])) this.#actionOwners.set(key, owner);
    this.#extendAccessors(stateKeys, actions, rebuilt);
    for (const [refName, suffix, slice] of this.#built.staleSlices(slices, rebuilt))
      this.#buildSlice(refName, suffix, slice);
  }

  //? Told to nobody: a render reads the first key, and the values are the ones it would have found from the start. A name
  //? held by now was brought by a store merged after this one, or is this store's own.
  #generate(store: StoreCls) {
    const layer = StoreLayers.of(store).generated?.();
    if (!layer) return;
    const stateKeys = Object.keys(layer[STATE_INIT_META]).filter((key) => !Object.hasOwn(this.#state, key));
    const values = evaluateInitializers(Object.fromEntries(stateKeys.map((key) => [key, layer[STATE_INIT_META][key]])));
    for (const state of [this.#late, this.#state, this.#serverState]) Object.assign(state, values);
    const actions = Object.fromEntries(
      Object.entries(layer[ACTION_META]).filter(([key]) => !Object.hasOwn(this.#ctx, key)),
    );
    this.#extend(stateKeys, { ...layer, [ACTION_META]: actions }, { [store.refName]: store.slice });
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
    if (hydrate) this.#persistence.hydrate(next, addedKeys);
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
      if (!this.#built.takeAction(k, method)) continue;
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
        if (!Object.hasOwn(this.use, k) || (formRefName && !this.#built.hasFormUse(k))) {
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
          if (formRefName) this.#built.markFormUse(k);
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
      if (!this.#built.runs(k, actions[k]) || StoreFacade.isBuiltFrom(this.do, k, actions[k])) continue;
      rebuilt.add(k);
      const dispatch = (...args: unknown[]) => this.#dispatch.run(k, args);
      // Carried over, not rebuilt: a generated setter's tag holds the state path this wrapper cannot know.
      this.do[k] = StoreFacade.builtFrom(tagAction(dispatch, actionTagOf(actions[k]) ?? { action: k }), actions[k]);
    }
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
    this.#built.markSlice(refName, suffix, serializedSlice, [
      ...Object.values(namesOfSliceAction),
      ...stateKeys,
      ...stateKeys.map((key) => stateSetterName(key)),
    ]);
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
    for (const draft of Object.values(meta.drafts)) this.#persistence.addDraft(draft);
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

  /** Writes every pending draft now, cancelling its debounce. */
  flushDrafts = () => this.#persistence.flush();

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
      if (this.#derivedMeta.derivedKeys.has(key))
        throw new StoreStateError("derivedStateWrite", `Cannot set derived state directly: ${key}`);
    }
  }
}
