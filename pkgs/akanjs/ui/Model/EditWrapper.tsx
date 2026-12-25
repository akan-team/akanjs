"use client";
import { cn } from "akanjs/client";
import { modelNames } from "akanjs/common";
import type { SliceMeta } from "akanjs/fetch";
import { st } from "akanjs/store";
import { type ReactNode, useRef } from "react";

import { agentAttrs } from "../agentAttrs";
import { classOfPressable, usePressable } from "../focusables";
import { type DraftProp, editDraftScope } from "./draftScope";
import { resetModels } from "./resetModels";
import { useRowVerbTool } from "./useRowVerbTool";

interface EditWrapperProps {
  className?: string;
  children: ReactNode;
  slice: SliceMeta;
  modelId: string;
  modal?: string | null;
  disabled?: boolean;
  resets?: string[] | null;
  /** Draft recovery for the form this opens. `false` turns it off; a string names the scope explicitly. */
  draft?: DraftProp;
}

export default function EditWrapper({
  children,
  slice,
  modelId,
  className,
  modal,
  disabled,
  resets,
  draft,
}: EditWrapperProps) {
  const { refName: modelName } = slice;
  const names = modelNames(modelName);
  const storeDo = st.do as unknown as { [key: string]: (...args: any[]) => Promise<void> };
  const editModel = useRowVerbTool("edit", modelName, disabled ? null : names.editModel, (id) => {
    void storeDo[names.editModel](id, { modal, draftScope: editDraftScope(draft, id) });
    resetModels(resets);
  });
  const ref = useRef<HTMLDivElement>(null);
  const bare = usePressable(ref);
  const pressable = disabled ? null : bare;
  return (
    <div
      {...pressable}
      ref={ref}
      className={cn("cursor-pointer", classOfPressable(className, !!pressable))}
      onClick={(e) => {
        if (disabled) return;
        e.stopPropagation();
        void editModel(modelId);
      }}
      {...agentAttrs(editModel)}
    >
      {children}
    </div>
  );
}
