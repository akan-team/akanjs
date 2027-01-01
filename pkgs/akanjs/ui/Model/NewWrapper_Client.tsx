"use client";
import type { GetStateObject } from "akanjs/base";
import { cn, usePage } from "akanjs/client";
import { capitalize, modelNames } from "akanjs/common";
import { ConstantRegistry } from "akanjs/constant";
import type { SliceMeta } from "akanjs/fetch";
import { st } from "akanjs/store";
import { type ReactNode, useRef } from "react";

import { noteGiven } from "../../store/newFormOf";
import { broughtIn, isBroughtElsewhere } from "../../store/openSeq";
import { seedDatesOf } from "../../store/seedDates";
import { agentAttrs } from "../agentAttrs";
import { classOfPressable, usePressable } from "../focusables";
import { usePageKey } from "../usePageAddress";
import { type DraftProp, newDraftScope } from "./draftScope";
import { NewFormOrigin } from "./newFormOrigin";
import { resetModels } from "./resetModels";

interface NewWrapperProps<Full = any> {
  className?: string;
  children: ReactNode;
  slice: SliceMeta;
  partial?: Partial<Full>;
  setDefault?: boolean;
  modal?: string | null;
  resets?: string[] | null;
  namespace?: string;
  draft?: DraftProp;
}

export const NewWrapper_Client = <Full,>({
  children,
  slice,
  partial,
  setDefault,
  className,
  modal,
  resets,
  namespace,
  draft,
}: NewWrapperProps<Full>) => {
  const { path } = usePage();
  const { refName, sliceName } = slice;
  const modelName = refName;
  const names = modelNames(modelName);
  const storeDo = st.do as unknown as { [key: string]: (...args: any[]) => Promise<void> };
  const storeUse = st.use as { [key: string]: () => unknown };
  const modelModal = storeUse[names.modelModal]() as string | null;
  const page = usePageKey();
  //? An app keeps the page before under this one, with the form it brought still open there.
  const isUnder = st.sel(() => isBroughtElsewhere(broughtIn(st, names.model), page));
  const disabled = !isUnder && (modelModal === "edit" || (!!modal && modelModal === modal));
  // The slice is the natural key; only a second trigger on the same screen (its own `partial`) needs a namespace.
  const newModel = st
    .tool(`${sliceName.replace(modelName, names.newModel)}${namespace ? `In${capitalize(namespace)}` : ""}`, {
      guard: () => (disabled ? `A ${modelName} form is already open.` : true),
    })
    .desc(`Open the form that creates a ${modelName}.`)
    .exec(() => {
      const cnst = ConstantRegistry.getDatabase(modelName);
      const crystal = noteGiven(
        new cnst.full().set(partial as unknown as GetStateObject<Full>),
        partial as object,
      ) as Full;
      const seedDates = seedDatesOf(cnst.full, partial, crystal as object);
      const draftScope = newDraftScope(draft, {
        seed: partial,
        modal: modal ?? "edit",
        sliceName,
        routePath: path,
      });
      NewFormOrigin.set(modelName, sliceName);
      void storeDo[names.newModel](crystal, { modal, setDefault, sliceName, draftScope, seedDates });
      resetModels(resets);
    });
  const ref = useRef<HTMLDivElement>(null);
  const pressable = usePressable(ref);
  return (
    <div
      {...pressable}
      ref={ref}
      // Stays a stop while its form is open, so the focus has somewhere to come back to.
      aria-disabled={(pressable && disabled) || undefined}
      className={cn(
        !disabled && "cursor-pointer",
        disabled && "pointer-events-none",
        classOfPressable(className, !!pressable),
      )}
      onClick={(e) => {
        e.stopPropagation();
        if (disabled) return;
        void newModel();
      }}
      {...agentAttrs(newModel)}
    >
      {children}
    </div>
  );
};
