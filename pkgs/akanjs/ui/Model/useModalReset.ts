"use client";
import { type modelNames, stateSetterName } from "akanjs/common";
import { st } from "akanjs/store";
import { useEffect, useRef } from "react";

// Editors that unmounted while open, waiting one microtask for a remount of the same editor to claim
// the modal back before the store gets reset. Keyed so a re-keyed list row cancels its own predecessor.
const pendingModalResets = new Map<string, { cancel: () => void }>();
const modalResetKey = (model: string, modalName: string, modalId?: string) => `${model}|${modalName}|${modalId ?? ""}`;

interface ModalResetOptions {
  modelName: string;
  names: ReturnType<typeof modelNames>;
  modal?: string;
  modalId?: string;
  isModalOpen: boolean;
}

export const useModalReset = ({ modelName, names, modal, modalId, isModalOpen }: ModalResetOptions) => {
  const storeDo = st.do as unknown as { [key: string]: (...args: any[]) => Promise<void> };
  const ownershipRef = useRef({ wasOpen: false, modalName: modal ?? "edit", modalId });
  useEffect(() => {
    ownershipRef.current = {
      wasOpen: ownershipRef.current.wasOpen || isModalOpen,
      modalName: modal ?? "edit",
      modalId,
    };
  }, [isModalOpen, modal, modalId]);
  useEffect(() => {
    pendingModalResets.get(modalResetKey(modelName, modal ?? "edit", modalId))?.cancel();
    return () => {
      // Openness lives in the store, so an editor torn down while open would leave `<model>Modal` set and reopen on
      // the next mount. Reset only what this editor owns, after a same-commit remount had its chance to claim it.
      const { wasOpen, modalName, modalId } = ownershipRef.current;
      if (!wasOpen) return;
      const key = modalResetKey(modelName, modalName, modalId);
      let cancelled = false;
      pendingModalResets.set(key, {
        cancel: () => {
          cancelled = true;
        },
      });
      queueMicrotask(() => {
        pendingModalResets.delete(key);
        if (cancelled) return;
        const state = st.get() as unknown as { [key: string]: unknown };
        if (state[names.modelModal] !== modalName) return;
        const formId = (state[names.modelForm] as { id: string | null } | undefined)?.id ?? null;
        if (formId !== (modalId ?? null)) return;
        void storeDo[stateSetterName(names.modelModal)](null);
      });
    };
  }, []);
};
