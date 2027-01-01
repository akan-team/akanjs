"use client";
import { usePageActivityState } from "akanjs/client";
import { lowerlize, modelNames } from "akanjs/common";
import type { SliceMeta } from "akanjs/fetch";
import { st } from "akanjs/store";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { markBroughtIn } from "../../store/openSeq";
import { typingSelector } from "../focusables";
import { namedStore } from "../namedStore";
import { usePageKey } from "../usePageAddress";
import { openPageForm, type PageForm, recordOfEdit } from "./openPageForm";

interface FormAnewOptions<Full> extends Omit<PageForm<Full>, "slice" | "modelEdit"> {
  slice: SliceMeta;
  modelEdit: PageForm<Full>["modelEdit"] | undefined;
}

/**
 * Brings the form of a page again, where the one it brought is saved. `turn` is a key for the fields, which hold texts
 * and marks of their own.
 */
export const useFormAnew = <Full extends { id: string }>({ slice, modelEdit, ...page }: FormAnewOptions<Full>) => {
  const names = useMemo(() => modelNames(lowerlize(slice.refName)), []);
  const pageKey = usePageKey();
  const isFront = usePageActivityState().activity === "current";
  const [turn, setTurn] = useState(0);
  const openAnew = (saved?: Full) => {
    if (!modelEdit) return;
    openPageForm({ ...page, slice, modelEdit }, saved ? { model: saved, viewAt: new Date(), isStale: false } : null);
    const { editor, modal = "edit" } = page;
    markBroughtIn(st, names.model, { from: editor, by: editor, modal, page: pageKey });
  };
  const actions = {
    saved: (saved: Full, typed: object) => {
      openAnew(modelEdit && recordOfEdit(modelEdit, names) ? saved : undefined);
      if (Object.keys(typed).length)
        namedStore.set((state) => {
          Object.assign(state[names.modelForm] as object, typed);
        });
      //? One who types on keeps the field under their hands.
      if (!document.activeElement?.matches(typingSelector)) setTurn((turn) => turn + 1);
    },
  };
  const actionsRef = useRef<typeof actions | null>(null);
  useEffect(() => {
    actionsRef.current = isFront ? actions : null;
    return () => {
      actionsRef.current = null;
    };
  });
  const bringSaved = useCallback((saved: Full, typed: object) => actionsRef.current?.saved(saved, typed), []);
  return { turn, bringSaved };
};
