import { DataList } from "akanjs/base";
import { databaseStateNames } from "akanjs/common";
import { type ConstantModel, ConstantRegistry, type DefaultOf, type ProtoLightFile } from "akanjs/constant";
import type { ExtractSort, FilterInstance } from "akanjs/document";
import type {
  SerializedSlice,
  SlceCnstCapitalizedRefName,
  SlceCnstDefault,
  SlceCnstFull,
  SlceCnstInsight,
  SlceCnstLight,
  SlceCnstRefName,
  SlceDbFilter,
  SlceDbSort,
  SliceCls,
} from "akanjs/signal";
import { noteGiven } from "./newFormOf";
import { sliceKeysOf } from "./sliceKeys";
import type { StoreSliceArgs, StoreSliceMap, StoreSliceSuffixCap, Submit } from "./types";

/** Armed by `new<Model>` / `edit<Model>`, cleared by a submit or a reset. */
export interface DraftState {
  key: string;
  /** Hash of the form as opened; a write only becomes a draft once the form moves off it. */
  baseHash: string;
  /** The same of the form a restored draft was typed into, whose worked-out defaults this opening does not have. */
  draftedHash?: string;
  /** The fields that hash stands for; none for the whole form. */
  drafted?: string[];
  /** The edited record's `updatedAt` at open time, or null for a new form. */
  baseUpdatedAt: string | null;
  /** Read from storage, awaiting the user's decision. Drives the restore bar. */
  pending: {
    savedAt: Date;
    form: object;
    changed?: string[];
    baseUpdatedAt?: string | null;
    saveKey?: string;
  } | null;
  /** Set while a draft is the thing in the form. Drives the "continuing, saved n minutes ago" chip. */
  appliedAt: Date | null;
}

/** Opaque tickets of the uploads in flight, per `File` field of the form; `{}` when nothing is uploading. */
export type FormUploading<_Default> = {
  [K in keyof _Default as _Default[K] extends (ProtoLightFile | null) | ProtoLightFile[] ? K : never]?: string[];
};

export interface SliceStateValues<Default, Light extends { id: string }, Insight, Args, Sort> {
  defaultModel: Default;
  modelList: DataList<Light>;
  modelListLoading: boolean;
  modelInitList: DataList<Light>;
  modelInitAt: Date;
  modelStaleAt: Date;
  modelSelection: DataList<Light>;
  modelInsight: Insight;
  lastPageOfModel: number;
  pageOfModel: number;
  limitOfModel: number;
  hasMoreOfModel: boolean;
  isCumulativeOfModel: boolean;
  isRefreshingOfModel: boolean;
  hasInsightOfModel: boolean;
  queryArgsOfModel: Args;
  sortOfModel: Sort;
}
export type SliceStateKey = keyof SliceStateValues<unknown, { id: string }, unknown, unknown, unknown>;
interface SliceStateNames<RefName extends string, Model extends string, Suffix extends string> {
  defaultModel: `default${Model}${Suffix}`;
  modelList: `${RefName}List${Suffix}`;
  modelListLoading: `${RefName}ListLoading${Suffix}`;
  modelInitList: `${RefName}InitList${Suffix}`;
  modelInitAt: `${RefName}InitAt${Suffix}`;
  modelStaleAt: `${RefName}StaleAt${Suffix}`;
  modelSelection: `${RefName}Selection${Suffix}`;
  modelInsight: `${RefName}Insight${Suffix}`;
  lastPageOfModel: `lastPageOf${Model}${Suffix}`;
  pageOfModel: `pageOf${Model}${Suffix}`;
  limitOfModel: `limitOf${Model}${Suffix}`;
  hasMoreOfModel: `hasMoreOf${Model}${Suffix}`;
  isCumulativeOfModel: `isCumulativeOf${Model}${Suffix}`;
  isRefreshingOfModel: `isRefreshingOf${Model}${Suffix}`;
  hasInsightOfModel: `hasInsightOf${Model}${Suffix}`;
  queryArgsOfModel: `queryArgsOf${Model}${Suffix}`;
  sortOfModel: `sortOf${Model}${Suffix}`;
}
type _SliceMap<S extends SliceCls> = StoreSliceMap<S>;
type _StateRefName<S extends SliceCls> = SlceCnstRefName<S>;
type _StateCap<S extends SliceCls> = SlceCnstCapitalizedRefName<S>;
type _StateFull<S extends SliceCls> = SlceCnstFull<S>;
type _StateLight<S extends SliceCls> = SlceCnstLight<S>;
type _StateInsight<S extends SliceCls> = SlceCnstInsight<S>;
type _StateDefault<S extends SliceCls> = SlceCnstDefault<S>;
type _StateFilter<S extends SliceCls> = SlceDbFilter<S>;
type _StateSort<S extends SliceCls> = SlceDbSort<S>;

export type BaseState<RefName extends string, Full, _Default = DefaultOf<Full>> = {
  [K in RefName]: Full | null;
} & {
  [K in `${RefName}Loading`]: string | boolean;
} & {
  [K in `${RefName}Form`]: _Default;
} & {
  [K in `${RefName}FormLoading`]: string | boolean;
} & {
  [K in `${RefName}FormUploading`]: FormUploading<_Default>;
} & {
  [K in `${RefName}Submit`]: Submit;
} & {
  [K in `${RefName}ViewAt`]: Date;
} & {
  [K in `${RefName}Modal`]: string | null;
} & {
  [K in `${RefName}FormDraft`]: DraftState | null;
} & {
  [K in `${RefName}Operation`]: "sleep" | "reset" | "idle" | "error" | "loading";
};
export type SliceState<
  RefName extends string,
  Suffix extends string,
  Full,
  Light extends { id: string },
  Args,
  Insight,
  Filter extends FilterInstance,
  _CapitalizedRefName extends string = Capitalize<RefName>,
  _CapitalizedSuffix extends string = Capitalize<Suffix>,
  _Default = DefaultOf<Full>,
  _Sort = ExtractSort<Filter>,
> = {
  [Key in SliceStateKey as SliceStateNames<RefName, _CapitalizedRefName, _CapitalizedSuffix>[Key]]: SliceStateValues<
    _Default,
    Light,
    Insight,
    Args,
    _Sort
  >[Key];
};

type SuffixedSliceStateKey<Suffixes extends PropertyKey> = {
  [Suffix in Suffixes]: { [Key in SliceStateKey]: [Suffix, Key] }[SliceStateKey];
}[Suffixes];
type DefaultSliceStateFields<
  SlceCls extends SliceCls,
  _RefName extends string,
  _CapRefName extends string,
  _Full,
  _Light extends { id: string },
  _Insight,
  _Default,
  _Sort,
  _Suffixes extends keyof _SliceMap<SlceCls> = keyof _SliceMap<SlceCls>,
> = {
  [
    Pair in SuffixedSliceStateKey<_Suffixes> as SliceStateNames<
      _RefName,
      _CapRefName,
      StoreSliceSuffixCap<SlceCls, Pair[0]>
    >[Pair[1]]
  ]: SliceStateValues<_Default, _Light, _Insight, StoreSliceArgs<SlceCls, Pair[0]>, _Sort>[Pair[1]];
};

export type DefaultState<
  SlceCls extends SliceCls,
  _RefName extends _StateRefName<SlceCls> = _StateRefName<SlceCls>,
  _Full = _StateFull<SlceCls>,
  _Light extends { id: string } = _StateLight<SlceCls>,
  _Insight = _StateInsight<SlceCls>,
  _Filter extends FilterInstance = _StateFilter<SlceCls>,
  _CapitalizedRefName extends string = _StateCap<SlceCls>,
  _Default = _StateDefault<SlceCls>,
  _Sort = _StateSort<SlceCls>,
> = BaseState<_RefName, _Full, _Default> &
  DefaultSliceStateFields<SlceCls, _RefName, _CapitalizedRefName, _Full, _Light, _Insight, _Default, _Sort>;

/** @internal */
export const createDatabaseState = (refName: string) => {
  const cnst = ConstantRegistry.getDatabase(refName);
  const names = databaseStateNames(refName);
  const baseState = {
    [names.model]: null,
    [names.modelLoading]: true,
    [names.modelForm]: new cnst.input() as object,
    [names.modelFormLoading]: true,
    [names.modelFormUploading]: {},
    [names.modelSubmit]: { disabled: true, loading: false, times: 0 },
    [names.modelViewAt]: new Date(0),
    [names.modelModal]: null,
    [names.modelDraft]: null,
    [names.modelOperation]: "sleep",
  };
  return baseState;
};
const sliceStateDefaults = (
  cnst: ConstantModel,
): SliceStateValues<object, { id: string }, object, unknown[], string> => ({
  defaultModel: noteGiven(new cnst.full() as object),
  modelList: new DataList(),
  modelListLoading: true,
  modelInitList: new DataList(),
  modelInitAt: new Date(0),
  modelStaleAt: new Date(0),
  modelSelection: new DataList(),
  modelInsight: new cnst.insight() as object,
  lastPageOfModel: 1,
  pageOfModel: 1,
  limitOfModel: 20,
  hasMoreOfModel: false,
  isCumulativeOfModel: false,
  isRefreshingOfModel: false,
  hasInsightOfModel: true,
  queryArgsOfModel: [],
  sortOfModel: "latest",
});
/** @internal */
export const createSliceState = (refName: string, slice: { [key: string]: SerializedSlice }) => {
  const cnst = ConstantRegistry.getDatabase(refName);
  const sliceState: Record<string, unknown> = {};
  for (const suffix of Object.keys(slice)) {
    const namesOfSlice = sliceKeysOf(refName, suffix).state;
    const values = sliceStateDefaults(cnst);
    for (const key of Object.keys(values) as SliceStateKey[]) sliceState[namesOfSlice[key]] = values[key];
  }
  return sliceState;
};
