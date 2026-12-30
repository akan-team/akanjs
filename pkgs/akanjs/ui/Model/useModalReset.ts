"use client";
import { lowerlize, modelNames, stateSetterName } from "akanjs/common";
import type { SliceMeta } from "akanjs/fetch";
import { st } from "akanjs/store";
import { useEffect, useMemo, useRef } from "react";
import { openSeqIn } from "../../store/openSeq";
import { modelStateNow, namedStore } from "../namedStore";
import { EditSeed } from "./editSeed";
import { leftFormMark } from "./leftForm";
import { NewFormOrigin } from "./newFormOrigin";

// Editors that unmounted while open, waiting one microtask for a remount of the same editor to claim
// the modal back before the store gets reset. Keyed so a re-keyed list row cancels its own predecessor.
const pendingModalResets = new Map<string, { path: string; cancel: () => void }>();
const modalResetKey = (model: string, modalName: string, modalId?: string) => `${model}|${modalName}|${modalId ?? ""}`;

interface ModalResetOptions {
  slice: SliceMeta;
  modal?: string;
  modalId?: string;
  isModalOpen: boolean;
  path: string;
  type: "modal" | "form" | "empty";
  /** When the record of an edit page was read. */
  viewAt: unknown;
}

export const useModalReset = ({ slice, modal, modalId, isModalOpen, path, type, viewAt }: ModalResetOptions) => {
  const { refName } = slice;
  const modelName = lowerlize(refName);
  const names = useMemo(() => modelNames(modelName), []);
  const ownershipRef = useRef({ isOpen: false, wasOpen: false, modalName: modal ?? "edit", modalId, path });
  useEffect(() => {
    ownershipRef.current = {
      isOpen: isModalOpen,
      wasOpen: ownershipRef.current.wasOpen || isModalOpen,
      modalName: modal ?? "edit",
      modalId,
      path,
    };
  }, [isModalOpen, modal, modalId, path]);
  const leftRef = useRef<{ mark: string; origin: string | null } | null>(null);
  useEffect(() => {
    const left = leftRef.current;
    leftRef.current = null;
    const isAsLeft = left?.mark === leftFormMark(names.model) && !modelStateNow(names, "modelModal");
    // Mounted all along under the pages of the stack, so it shows the form again as it was left.
    if (left && isAsLeft && !EditSeed.isStale(viewAt)) {
      if (left.origin) NewFormOrigin.set(modelName, left.origin);
      void namedStore.do[stateSetterName(names.modelModal)](ownershipRef.current.modalName);
    }
    const pending = pendingModalResets.get(modalResetKey(modelName, modal ?? "edit", modalId));
    // The dialog of another page opens for nobody; a form that is the page takes over what an action opened for it.
    if (pending?.path === path || type !== "modal") pending?.cancel();
    return () => {
      // Openness lives in the store, so an editor torn down while open would leave `<model>Modal` set and reopen on
      // the next mount. Reset only what this editor owns, after a same-commit remount had its chance to claim it.
      const { isOpen, wasOpen, modalName, modalId, path } = ownershipRef.current;
      const isAwaited = !!modalId && modelStateNow(names, "modelFormLoading") === modalId;
      if (!wasOpen && !isAwaited) return;
      const key = modalResetKey(modelName, modalName, modalId);
      const { form: opened } = openSeqIn(st, names.model);
      let cancelled = false;
      pendingModalResets.set(key, {
        path,
        cancel: () => {
          cancelled = true;
        },
      });
      queueMicrotask(() => {
        pendingModalResets.delete(key);
        if (cancelled || openSeqIn(st, names.model).form !== opened) return;
        if (modelStateNow(names, "modelModal") !== modalName) return;
        const formId = (modelStateNow(names, "modelForm") as { id: string | null } | undefined)?.id || null;
        if (!isAwaited && formId !== (modalId ?? null)) return;
        if (isOpen && (!modalId || type !== "modal"))
          leftRef.current = { mark: leftFormMark(names.model), origin: NewFormOrigin.get(modelName) };
        void namedStore.do[stateSetterName(names.modelModal)](null);
      });
    };
  }, []);
};
