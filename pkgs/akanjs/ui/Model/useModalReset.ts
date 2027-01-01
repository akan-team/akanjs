"use client";
import { usePageActivityState } from "akanjs/client";
import { lowerlize, modelNames, stateSetterName } from "akanjs/common";
import type { SliceMeta } from "akanjs/fetch";
import { st } from "akanjs/store";
import { useEffect, useMemo, useRef } from "react";

import { broughtIn, endBroughtIn, isBroughtAs, markBroughtIn, markLeftIn } from "../../store/openSeq";
import { modelStateNow, namedStore } from "../namedStore";
import { usePageKey } from "../usePageAddress";

// Editors that unmounted while open, waiting one microtask for a remount of the same editor to claim
// the modal back before the store gets reset. Keyed so a re-keyed list row cancels its own predecessor.
const pendingModalResets = new Map<string, { isBrought: boolean; cancel: () => void }>();
const modalResetKey = (model: string, modalName: string, modalId?: string) => `${model}|${modalName}|${modalId ?? ""}`;

interface ModalResetOptions {
  slice: SliceMeta;
  modal?: string;
  modalId?: string;
  isModalOpen: boolean;
  /** A `page` editor brings its own form, a `dialog` waits to be asked, and a `step` goes on with the form there is. */
  kind: "page" | "dialog" | "step";
  /** Names it in the record of opens. */
  editor: object;
}

export const useModalReset = ({ slice, modal, modalId, isModalOpen, kind, editor }: ModalResetOptions) => {
  const { refName } = slice;
  const modelName = lowerlize(refName);
  const names = useMemo(() => modelNames(modelName), []);
  const page = usePageKey();
  const { activity } = usePageActivityState();
  const ownershipRef = useRef({ wasOpen: false, modalName: modal ?? "edit", modalId });
  useEffect(() => {
    ownershipRef.current = {
      wasOpen: ownershipRef.current.wasOpen || isModalOpen,
      modalName: modal ?? "edit",
      modalId,
    };
  }, [isModalOpen, modal, modalId]);
  useEffect(() => {
    const name = modal ?? "edit";
    const left = pendingModalResets.get(modalResetKey(modelName, name, modalId));
    //? A hidden page that is the next one down again runs this too, and takes nothing over from the page that leaves.
    const isUnder = activity === "prev";
    if (!isUnder && (kind !== "dialog" || !left?.isBrought)) left?.cancel();
    const formId = (modelStateNow(names, "modelForm") as { id: string | null } | undefined)?.id || undefined;
    const begun = kind === "step" && formId === modalId ? broughtIn(st, names.model) : undefined;
    if (begun?.modal === name) {
      markBroughtIn(st, names.model, { from: begun.from, by: editor, modal: name, page });
      if (begun.isLeft) void namedStore.do[stateSetterName(names.modelModal)](name);
    }
    return () => {
      // Openness lives in the store, so an editor torn down while open would leave `<model>Modal` set and reopen on
      // the next mount. Reset only what this editor owns, after a same-commit remount had its chance to claim it.
      const { wasOpen, modalName, modalId } = ownershipRef.current;
      if (!wasOpen) return;
      const key = modalResetKey(modelName, modalName, modalId);
      const isBrought = broughtIn(st, names.model)?.by === editor;
      let cancelled = false;
      pendingModalResets.set(key, {
        isBrought,
        cancel: () => {
          cancelled = true;
        },
      });
      queueMicrotask(() => {
        pendingModalResets.delete(key);
        if (cancelled) return;
        if (modelStateNow(names, "modelModal") !== modalName) return;
        const formId = (modelStateNow(names, "modelForm") as { id: string | null } | undefined)?.id ?? null;
        const brought = broughtIn(st, names.model);
        if (isBrought) {
          // Whatever has opened since was asked for, by the page that came or by the app on its way there.
          if (brought?.by !== editor) return;
          if (modalId) endBroughtIn(st, names.model);
          else markLeftIn(st, names.model);
        } else if (isBroughtAs(brought, modalName) || formId !== (modalId ?? null)) return;
        void namedStore.do[stateSetterName(names.modelModal)](null);
      });
    };
  }, []);
};
