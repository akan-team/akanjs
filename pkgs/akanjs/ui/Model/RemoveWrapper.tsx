"use client";
import { cn, usePage } from "akanjs/client";
import { modelNames } from "akanjs/common";
import type { SliceMeta } from "akanjs/fetch";
import type { ReactNode } from "react";

import { agentAttrs } from "../agentAttrs";
import { namedStore } from "../namedStore";
import { Popconfirm } from "../Popconfirm";
import { announceRemoved } from "../removed";
import { useRowVerbTool } from "./useRowVerbTool";

interface RemoveWrapperProps {
  className?: string;
  children: ReactNode;
  slice: SliceMeta;
  modelId: string;
  name: string;
  modal?: string | null;
}

export default function RemoveWrapper({ children, slice, name, modelId, className, modal }: RemoveWrapperProps) {
  const { l } = usePage();
  const { refName: modelName } = slice;
  const names = modelNames(modelName);
  const removeModel = useRowVerbTool("remove", modelName, names.removeModel, async (id) => {
    await namedStore.do[names.removeModel](id, { modal });
    announceRemoved(l, modelName);
  });
  return (
    <Popconfirm
      title={l("base.removeModel", { model: l(`${modelName}.modelName` as "base.new") })}
      description={<div>{l("base.sureToRemove", { model: l(`${modelName}.modelName` as "base.new"), name })}</div>}
      onConfirm={() => {
        void removeModel(modelId);
      }}
    >
      <div className={cn("cursor-pointer", className)} {...agentAttrs(removeModel)}>
        {children}
      </div>
    </Popconfirm>
  );
}
