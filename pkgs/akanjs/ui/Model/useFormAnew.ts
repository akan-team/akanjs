"use client";
import { usePageActivityState } from "akanjs/client";
import { lowerlize, modelNames } from "akanjs/common";
import type { SliceMeta } from "akanjs/fetch";
import { st } from "akanjs/store";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { broughtIn, markBroughtIn } from "../../store/openSeq";
import { typingSelector } from "../focusables";
import { modelStateNow, namedStore } from "../namedStore";
import { usePageKey } from "../usePageAddress";
import { editDraftScope } from "./draftScope";
import { openPageForm, type PageForm, recordOfEdit } from "./openPageForm";

interface FormAnewOptions<Full> extends Omit<PageForm<Full>, "slice" | "modelEdit"> {
  slice: SliceMeta;
  modelEdit: PageForm<Full>["modelEdit"] | undefined;
}

/**
 * Brings the form of a page again, where the one it brought is saved or left by who typed in it. `turn` is a key for the
 * fields, which hold texts and marks of their own.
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
    left: () => {
      if (broughtIn(st, names.model)?.from !== page.editor || !modelEdit) return;
      if (modelStateNow(names, "modelModal") !== (page.modal ?? "edit")) return;
      const record = recordOfEdit(modelEdit, names);
      if (!record) openAnew();
      else void namedStore.do[names.loadModelFormDraft](editDraftScope(page.draft, record.model.id));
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
  const bringLeft = useCallback(() => actionsRef.current?.left(), []);
  return { turn, bringSaved, bringLeft };
};
