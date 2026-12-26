"use client";
import { usePage } from "akanjs/client";
import type { SliceMeta } from "akanjs/fetch";
import { Select } from "../Select";
import { dictLabel } from "./dataText";
import type { QueryMakerState } from "./useQueryMaker";

interface QueryMakerKeyProps {
  className?: string;
  selectClassName?: string;
  slice: SliceMeta;
  state: QueryMakerState;
}

export const QueryMakerKey = ({ className, selectClassName, slice, state }: QueryMakerKeyProps) => {
  const { l } = usePage();
  const { queryKeys, setting, selectKey } = state;
  if (queryKeys.length < 2) return null;
  return (
    <Select<string>
      aria-label={l("base.filterBy")}
      className={className}
      selectClassName={selectClassName}
      value={setting.queryKey}
      options={queryKeys.map((queryKey) => ({
        label: dictLabel(l._, `${slice.refName}.query.${queryKey}`, queryKey),
        value: queryKey,
      }))}
      onChange={selectKey}
    />
  );
};
