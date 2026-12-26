"use client";
import { cn } from "akanjs/client";
import { modelNames } from "akanjs/common";
import type { SliceMeta } from "akanjs/fetch";
import { st } from "akanjs/store";
import { type ReactNode, useRef } from "react";

import { agentAttrs } from "../agentAttrs";
import { classOfPressable, usePressable } from "../focusables";
import { resetModels } from "./resetModels";
import { useRowVerbTool } from "./useRowVerbTool";

interface ViewWrapperProps {
  className?: string;
  children: ReactNode;
  slice: SliceMeta;
  modelId: string;
  modal?: string | null;
  resets?: string[] | null;
}

export default function ViewWrapper({ children, slice, modelId, className, modal, resets }: ViewWrapperProps) {
  const { refName: modelName } = slice;
  const names = modelNames(modelName);
  const storeDo = st.do as unknown as { [key: string]: (...args: any[]) => Promise<void> };
  const viewModel = useRowVerbTool("view", modelName, names.viewModel, (id) => {
    void storeDo[names.viewModel](id, { modal });
    resetModels(resets);
  });
  const ref = useRef<HTMLDivElement>(null);
  const pressable = usePressable(ref);
  return (
    <div
      {...pressable}
      ref={ref}
      className={cn("cursor-pointer", classOfPressable(className, !!pressable))}
      onClick={(e) => {
        e.stopPropagation();
        void viewModel(modelId);
      }}
      {...agentAttrs(viewModel)}
    >
      {children}
    </div>
  );
}
