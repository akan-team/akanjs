"use client";
import { fetch } from "akanjs/client";
import type { QuerySetting, SliceMeta } from "akanjs/fetch";
import type { SerializedArg } from "akanjs/signal";
import { useDebounce } from "akanjs/webkit";
import { useRef, useState } from "react";
import { namedStore } from "../namedStore";
import { sliceNamesOf } from "../sliceNamesOf";

export interface QueryMakerProps {
  className?: string;
  slice: SliceMeta;
  query?: QuerySetting;
  /** Where a completed filter goes. Defaults to the slice's own store, which is where a listing reads it. */
  onApply?: (setting: ResolvedQuerySetting) => void;
}
export interface QueryMakerState {
  queryKeys: string[];
  args: SerializedArg[];
  setting: ResolvedQuerySetting;
  selectKey: (queryKey: string) => void;
  setArg: (idx: number, value: unknown) => void;
  /** Applies a whole filter at once, for a control that stands for one — a dashboard tile, a saved view. */
  applySetting: (setting: QuerySetting) => void;
}
/** A setting whose thunk has been read, which is the only form the store and the wire accept. */
export interface ResolvedQuerySetting {
  queryKey: string;
  args: unknown[];
}

/** A filter's args may be written as a thunk, so that an arg relative to now is read when the filter is applied. */
export const resolveQuerySetting = (setting: QuerySetting): ResolvedQuerySetting => {
  const args = setting.args ?? setting.queryArgs;
  return { queryKey: setting.queryKey, args: typeof args === "function" ? args() : (args ?? []) };
};

// An arg the browser has no input for is one this maker cannot fill, so the filter taking it is not offered.
const isFillableArg = (arg: SerializedArg) => !arg.modelType;
export const defaultArg = (arg: SerializedArg) => ((arg.arrDepth ?? 0) > 0 ? [] : null);
// A cleared text input reads back as "" and a cleared list as [] — neither is a value the caller supplied.
const isFilledArg = (value: unknown) =>
  value !== null && value !== undefined && value !== "" && !(Array.isArray(value) && !value.length);
/** A filter the server will accept: every arg it declared as required has been given a value. */
export const isReadyQuery = (args: SerializedArg[], values: unknown[]) =>
  args.every((arg, idx) => arg.nullable || isFilledArg(values[idx]));

// A hook, not a component: the key select rides the toolbar while its args render under it — two places, one state.
export const useQueryMaker = ({ slice, query, onApply }: QueryMakerProps): QueryMakerState => {
  const { refName, sliceName } = slice;
  const { setQueryArgsOfModel } = sliceNamesOf(refName, sliceName).namesOfSlice;
  const filterQuery = fetch.filterQueryMap?.get(refName) ?? {};
  const queryKeys = Object.entries(filterQuery)
    .filter(([, args]) => args.every(isFillableArg))
    .map(([queryKey]) => queryKey);
  const [setting, setSetting] = useState<ResolvedQuerySetting>(
    query ? resolveQuerySetting(query) : { queryKey: queryKeys[0] ?? "any", args: [] },
  );
  // Read through a ref: the debounced callback is memoized on the first render, so a caller passing a fresh
  // closure each render would keep getting the very first one.
  const applyRef = useRef<(setting: ResolvedQuerySetting) => void>(() => undefined);
  applyRef.current = (setting) => {
    if (onApply) onApply(setting);
    else void namedStore.do[setQueryArgsOfModel](setting.queryKey, setting.args);
  };
  // Debounced because a text arg writes on every keystroke, and each write is a round trip.
  const applyQuery = useDebounce((setting: ResolvedQuerySetting) => {
    applyRef.current(setting);
  });
  const update = (setting: ResolvedQuerySetting) => {
    setSetting(setting);
    // A required arg not typed yet makes a query the server refuses, so it is held here instead of sent.
    if (isReadyQuery(filterQuery[setting.queryKey] ?? [], setting.args)) applyQuery(setting);
  };
  const args = filterQuery[setting.queryKey] ?? [];
  return {
    queryKeys,
    args,
    setting,
    selectKey: (queryKey) => {
      update({ queryKey, args: (filterQuery[queryKey] ?? []).map(defaultArg) });
    },
    setArg: (idx, value) => {
      update({ ...setting, args: args.map((arg, i) => (i === idx ? value : (setting.args[i] ?? defaultArg(arg)))) });
    },
    applySetting: (setting) => {
      update(resolveQuerySetting(setting));
    },
  };
};
