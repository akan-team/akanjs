"use client";
import { lowerlize, modelNames, stateSetterName } from "akanjs/common";
import type { SliceMeta } from "akanjs/fetch";
import { st } from "akanjs/store";
import { useEffect, useMemo, useRef } from "react";

import { openSeqIn } from "../../store/openSeq";
import { namedStore } from "../namedStore";

/**
 * Closes a dialog somebody opened once its form is emptied for the next person; the one that the page brings stays, and
 * `bringLeft` makes it theirs. Answers a key for the fields, as one may hold text that it has not put into the form yet.
 */
export const useEmptiedForm = (slice: SliceMeta, isOpenedDialog: boolean, bringLeft?: () => void) => {
  const names = useMemo(() => modelNames(lowerlize(slice.refName)), []);
  const emptied = namedStore.sel(() => openSeqIn(st, names.model).emptied);
  const seen = useRef(emptied);
  useEffect(() => {
    if (!emptied || seen.current === emptied) return;
    seen.current = emptied;
    //? An app may have opened another by now, or filled this one again.
    const isLeft = openSeqIn(st, names.model).form === emptied.at && namedStore.get()[names.modelForm] === emptied.form;
    if (!isLeft) return;
    if (isOpenedDialog) void namedStore.do[stateSetterName(names.modelModal)](null);
    else bringLeft?.();
  }, [emptied]);
  return emptied?.at ?? 0;
};
