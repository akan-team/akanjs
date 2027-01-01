"use client";
import { lowerlize, modelNames, stateSetterName } from "akanjs/common";
import type { SliceMeta } from "akanjs/fetch";
import { st } from "akanjs/store";
import { useEffect, useMemo, useRef } from "react";

import { broughtIn, markBroughtIn } from "../../store/openSeq";
import { modelStateNow, namedStore } from "../namedStore";

// Editors that unmounted while open, waiting one microtask for a remount of the same editor to claim
// the modal back before the store gets reset. Keyed so a re-keyed list row cancels its own predecessor.
const pendingModalResets = new Map<string, { isSeeded: boolean; cancel: () => void }>();
const modalResetKey = (model: string, modalName: string, modalId?: string) => `${model}|${modalName}|${modalId ?? ""}`;

interface ModalResetOptions {
  slice: SliceMeta;
  modal?: string;
  modalId?: string;
  isModalOpen: boolean;
  /** Its page brought the form it opens with. */
  isSeeded: boolean;
}

export const useModalReset = ({ slice, modal, modalId, isModalOpen, isSeeded }: ModalResetOptions) => {
  const { refName } = slice;
  const modelName = lowerlize(refName);
  const names = useMemo(() => modelNames(modelName), []);
  const ownershipRef = useRef({ wasOpen: false, modalName: modal ?? "edit", modalId });
  useEffect(() => {
    ownershipRef.current = {
      wasOpen: ownershipRef.current.wasOpen || isModalOpen,
      modalName: modal ?? "edit",
      modalId,
    };
  }, [isModalOpen, modal, modalId]);
  useEffect(() => {
    const left = pendingModalResets.get(modalResetKey(modelName, modal ?? "edit", modalId));
    if (isSeeded || !left?.isSeeded) left?.cancel();
    return () => {
      // Openness lives in the store, so an editor torn down while open would leave `<model>Modal` set and reopen on
      // the next mount. Reset only what this editor owns, after a same-commit remount had its chance to claim it.
      const { wasOpen, modalName, modalId } = ownershipRef.current;
      if (!wasOpen) return;
      const key = modalResetKey(modelName, modalName, modalId);
      let cancelled = false;
      pendingModalResets.set(key, {
        isSeeded,
        cancel: () => {
          cancelled = true;
        },
      });
      queueMicrotask(() => {
        pendingModalResets.delete(key);
        if (cancelled) return;
        if (modelStateNow(names, "modelModal") !== modalName) return;
        const formId = (modelStateNow(names, "modelForm") as { id: string | null } | undefined)?.id ?? null;
        const isNewLeft = isSeeded && !modalId && !formId;
        if (!isNewLeft && formId !== (modalId ?? null)) return;
        if (isNewLeft && broughtIn(st, names.model)) markBroughtIn(st, names.model, { isLeft: true });
        void namedStore.do[stateSetterName(names.modelModal)](null);
      });
    };
  }, []);
};
