import {
  ACTION_META,
  ACTION_OWNER_META,
  type Cls,
  type MergeAllActionTypes,
  type MergeAllKeyOfObjects,
  type SLICE_META,
  STATE_DERIVED_META,
  STATE_INIT_META,
  STATE_META,
} from "akanjs/base";
import { applyMixins } from "akanjs/common";
import type { FilterInstance } from "akanjs/document";
import type { ClientSignal } from "akanjs/fetch";
import type {
  SerializedSlice,
  SlceCnstCapitalizedRefName,
  SlceCnstDefault,
  SlceCnstFull,
  SlceCnstInput,
  SlceCnstInsight,
  SlceCnstLight,
  SlceDbFilter,
  SlceDbSort,
  SliceCls,
} from "akanjs/signal";
import { type DefaultAction, makeActions, makeFormSetter } from "./action";
import type { ActionOwner } from "./actionTag";
import { generatorsOf } from "./generatedNames";
import { createDatabaseState, createSliceState, type DefaultState } from "./state";
import {
  createDerivedStateBuilder,
  createEmptyDerivedMeta,
  createStateInitializerMap,
  createWritableStateBuilder,
  type DerivedStateBuilder,
  type DerivedStateOf,
  draftMetaOf,
  mergeDerivedMeta,
  resolveDerivedState,
  resolveWritableState,
  type StateDerivedMeta,
  type StateInitializerMap,
  type WritableStateBuilder,
  type WritableStateOf,
} from "./stateBuilder";
import { StoreDeclarationError } from "./storeDeclarationError";
import { type StoreLayer, StoreLayers } from "./storeLayers";
import type { InternalSlice, SetGet, SetGetWritable, StoreSliceMap, StoreSliceName, StoreSliceSuffix } from "./types";

type _SliceMap<S extends SliceCls> = StoreSliceMap<S>;
type _StoreInput<S extends SliceCls> = SlceCnstInput<S>;
type _StoreFull<S extends SliceCls> = SlceCnstFull<S>;
type _StoreLight<S extends SliceCls> = SlceCnstLight<S>;
type _StoreInsight<S extends SliceCls> = SlceCnstInsight<S>;
type _StoreFilter<S extends SliceCls> = SlceDbFilter<S>;
type _StoreCap<S extends SliceCls> = SlceCnstCapitalizedRefName<S>;
type _StoreDefault<S extends SliceCls> = SlceCnstDefault<S>;
type _StoreSort<S extends SliceCls> = SlceDbSort<S>;
type StoreSliceOf<
  SlceCls extends SliceCls,
  RefName extends string,
  Suffix extends keyof _SliceMap<SlceCls>,
  Input,
  Full,
  Light extends { id: string },
  Insight,
  Filter extends FilterInstance,
  CapitalizedRefName extends string,
  Default,
  Sort,
> = InternalSlice<
  _SliceMap<SlceCls>[Suffix],
  RefName,
  StoreSliceSuffix<SlceCls, Suffix>,
  Input,
  Full,
  Light,
  Insight,
  Filter,
  CapitalizedRefName,
  Default,
  Sort
>;

//? A bare `StoreCls` bounds what may register, and its key `${string}${Capitalize<string>}` would take in every slice of
//? a name whose second letter is no lowercase one (`s3File`, `eBook`), none of which fits the slice of an `any` model.
type StoreSliceKey<RefName extends string, Suffix extends string> = string extends RefName
  ? never
  : StoreSliceName<RefName, Suffix>;

export type StoreCls<
  RefName extends string = string,
  WritableState = any,
  Action = unknown,
  SlceCls extends SliceCls = any,
  DerivedState = unknown,
  State = WritableState & DerivedState,
  _Input = _StoreInput<SlceCls>,
  _Full = _StoreFull<SlceCls>,
  _Light extends { id: string } = _StoreLight<SlceCls>,
  _Insight = _StoreInsight<SlceCls>,
  _Filter extends FilterInstance = _StoreFilter<SlceCls>,
  _CapitalizedRefName extends string = _StoreCap<SlceCls>,
  _Default = _StoreDefault<SlceCls>,
  _Sort = _StoreSort<SlceCls>,
> = Cls<
  SetGetWritable<WritableState, State> &
    Action & {
      slice: {
        [
          Suffix in keyof _SliceMap<SlceCls> as Suffix extends string ? StoreSliceKey<RefName, Suffix> : never
        ]: StoreSliceOf<
          SlceCls,
          RefName,
          Suffix,
          _Input,
          _Full,
          _Light,
          _Insight,
          _Filter,
          _CapitalizedRefName,
          _Default,
          _Sort
        >;
      };
    },
  {
    readonly type: "module";
    readonly refName: RefName;
    [STATE_META]: State;
    [STATE_INIT_META]: StateInitializerMap;
    [STATE_DERIVED_META]: StateDerivedMeta;
    [ACTION_META]: { [key: string]: (...args: any[]) => any };
    [ACTION_OWNER_META]: { [key: string]: ActionOwner };
    slice: { [key: string]: SerializedSlice };
    _slice: SlceCls[typeof SLICE_META];
  }
>;

export type ModelStore<
  Sig extends ClientSignal<any, any, any> | string,
  WritableState,
  Action,
  DerivedState = unknown,
> = Sig extends string
  ? StoreCls<Sig, WritableState, Action, any, DerivedState>
  : Sig extends ClientSignal<any, any, any>
    ? StoreCls<
        Sig["refName"],
        WritableState & DefaultState<Sig["_slice"]>,
        Action & DefaultAction<Sig["_slice"]>,
        Sig["_slice"],
        DerivedState
      >
    : never;

export type StoreReturn<
  Sig extends ClientSignal<any, any, any> | string,
  WritableState,
  LibStores extends StoreCls[],
  DerivedState = unknown,
  _LibState = MergeAllKeyOfObjects<LibStores, typeof STATE_META>,
  _LibAction = MergeAllActionTypes<LibStores, keyof SetGet | "slice">,
> = ModelStore<Sig, WritableState & _LibState, _LibAction, DerivedState>;

type StateFactory<State> = (builder: WritableStateBuilder) => State;
type DerivedStateFactory<WritableState, DerivedState> = (builder: DerivedStateBuilder<WritableState>) => DerivedState;

export function store<Sig extends ClientSignal<any, any, any> | string, State, LibStores extends StoreCls[]>(
  sigRefOrRefName: Sig,
  state: StateFactory<State>,
  ...libStores: LibStores
): StoreReturn<Sig, WritableStateOf<State>, LibStores>;
export function store<
  Sig extends ClientSignal<any, any, any> | string,
  State,
  DerivedState,
  LibStores extends StoreCls[],
>(
  sigRefOrRefName: Sig,
  state: StateFactory<State>,
  derivedState: DerivedStateFactory<WritableStateOf<State>, DerivedState>,
  ...libStores: LibStores
): StoreReturn<Sig, WritableStateOf<State>, LibStores, DerivedStateOf<DerivedState>>;
export function store<Sig extends ClientSignal<any, any, any> | string, State>(
  sigRefOrRefName: Sig,
  stateFactory: StateFactory<State>,
  ...args: any[]
): any {
  const refName = typeof sigRefOrRefName === "string" ? sigRefOrRefName : sigRefOrRefName.refName;
  const signal: ClientSignal<any, any, any> | null = typeof sigRefOrRefName === "string" ? null : sigRefOrRefName;
  if (typeof stateFactory !== "function")
    throw new StoreDeclarationError(
      "stateFactoryRequired",
      "store() now requires a state factory: store(sig, ({ persist, session }) => ({ ... }))",
    );
  const [derivedStateFactory, libStores] =
    args.length && typeof args[0] === "function" && !isStoreCls(args[0]) ? [args[0], args.slice(1)] : [null, args];
  const storeCls = class Store {
    static refName = refName;
    static [STATE_DERIVED_META] = createEmptyDerivedMeta();
    static slice = {};
  } as unknown as StoreCls;
  const own = StoreLayers.empty();
  const writable = resolveWritableState(refName, stateFactory(createWritableStateBuilder()) as Record<string, any>);
  Object.assign(own[STATE_META], ...libStores.map((libStore: StoreCls) => libStore[STATE_META]), writable.shape);
  Object.assign(
    own[STATE_INIT_META],
    ...libStores.map(
      (libStore: StoreCls) => libStore[STATE_INIT_META] ?? createStateInitializerMap(libStore[STATE_META]),
    ),
    writable.initializers,
  );
  storeCls[STATE_DERIVED_META] = mergeDerivedMeta(
    ...libStores.map((libStore: StoreCls) => libStore[STATE_DERIVED_META]),
    writable.meta,
  );
  Object.assign(own[ACTION_META], ...libStores.map((libStore) => libStore[ACTION_META]));
  Object.assign(own[ACTION_OWNER_META], ...libStores.map((libStore) => libStore[ACTION_OWNER_META] ?? {}));
  applyMixins(storeCls, libStores);
  const derivedState = (derivedStateFactory?.(createDerivedStateBuilder()) ?? {}) as Record<string, unknown>;
  let generated: (() => StoreLayer) | null = null;
  if (signal) {
    const slices = signal.serializedSignal.slice ?? {};
    const draftMeta = draftMetaOf(refName);
    storeCls[STATE_DERIVED_META].drafts[draftMeta.formKey] = draftMeta;
    Object.assign(storeCls.slice, slices);
    generated = generatedLayerOf(signal, storeCls);
    if (typeof window === "undefined" || libStores.length || readsGenerated(signal, own, derivedState)) {
      const { [ACTION_OWNER_META]: owners, ...layer } = generated();
      for (const key of Object.keys(owners)) owners[key] = { ...own[ACTION_OWNER_META][key], ...owners[key] };
      Object.assign(own, StoreLayers.merge(own, { ...layer, [ACTION_OWNER_META]: owners }));
      generated = null;
    } else generateOnSuper(storeCls, generated);
  }
  if (derivedStateFactory) {
    const derived = resolveDerivedState(derivedState, new Set(Object.keys(own[STATE_META])));
    Object.assign(own[STATE_META], derived.shape);
    storeCls[STATE_DERIVED_META] = mergeDerivedMeta(storeCls[STATE_DERIVED_META], derived.meta);
  }
  return new StoreLayers(own, generated).on(storeCls) as any; // the declared return is a generic instantiation built from this call's own type arguments, so there is no `T` to name
}

/** Everything a store gets from its model, built once: on the prototype too, where an override's `super` finds it. */
const generatedLayerOf = ({ refName, fetch, serializedSignal }: ClientSignal<any, any, any>, storeCls: StoreCls) => {
  let layer: StoreLayer | null = null;
  const build = (): StoreLayer => {
    const slices = serializedSignal.slice ?? {};
    const state = { ...createDatabaseState(refName), ...createSliceState(refName, slices) };
    const actions = { ...makeFormSetter(refName, fetch), ...makeActions(refName, slices, fetch) };
    Object.assign(storeCls.prototype, actions);
    return {
      [STATE_META]: state,
      [STATE_INIT_META]: createStateInitializerMap(state),
      [ACTION_META]: actions,
      [ACTION_OWNER_META]: Object.fromEntries(Object.keys(actions).map((key) => [key, { refName }])),
    };
  };
  return () => (layer ??= build());
};

//? An override calls the generated action it replaces with `super`, which reads the prototype and nothing else.
const generateOnSuper = (storeCls: StoreCls, generated: () => StoreLayer) =>
  Object.setPrototypeOf(
    storeCls.prototype,
    new Proxy(Object.prototype, {
      get: (target, key) =>
        typeof key === "string" && !(key in target) ? generated()[ACTION_META][key] : Reflect.get(target, key),
    }),
  ) as object;

//? A state of the store's own under a generated name, and a computed value over a generated one, are settled at once.
const readsGenerated = (
  { refName, serializedSignal }: ClientSignal<any, any, any>,
  own: StoreLayer,
  derivedState: Record<string, unknown>,
) => {
  const suffixesOf = new Map([[refName as string, Object.keys(serializedSignal.slice ?? {})]]);
  const deps = Object.values(derivedState).flatMap((marker) => (marker as { deps?: string[] }).deps ?? []);
  return [...Object.keys(own[STATE_META]), ...Object.keys(derivedState), ...deps].some(
    (key) => generatorsOf(key, suffixesOf).length > 0,
  );
};

const isStoreCls = (value: unknown): value is StoreCls =>
  Boolean(value && typeof value === "function" && StoreLayers.has(value) && "refName" in value);
