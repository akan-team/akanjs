"use client";
import { cn, msg, router, usePage } from "akanjs/client";
import { modelNames } from "akanjs/common";
import type { SliceMeta } from "akanjs/fetch";
import { type ErrorReportOption, st } from "akanjs/store";
import { type ReactNode, useRef, useState } from "react";
import { AiOutlineDelete } from "react-icons/ai";

import { agentAttrs } from "../agentAttrs";
import { Button } from "../Button";
import { classOfPressable, useFocusHandOver, usePressable } from "../focusables";
import { Modal } from "../Modal";
import { inputRecipe } from "../recipe";
import { useRowVerbTool } from "./useRowVerbTool";

export interface RemoveProps {
  className?: string;
  name?: string;
  modelId: string;
  slice: SliceMeta;
  modal?: string | null;
  redirect?: string;
  title?: ReactNode;
  description?: ReactNode;
  /** Confirmation footer. Replacing it takes over the removal — call nothing else and the record stays. */
  action?: ReactNode;
  confirmLabel?: ReactNode;
  typeNameToRemove?: boolean;
  irreversible?: boolean;
  trigger?: ReactNode;
  children?: ReactNode;
}
export default function Remove({
  className,
  name = "",
  modelId,
  slice,
  modal,
  redirect,
  title,
  description,
  action,
  confirmLabel,
  typeNameToRemove,
  irreversible,
  trigger,
  children,
}: RemoveProps) {
  const { l } = usePage();
  const [repeatName, setRepeatName] = useState("");
  const [modalOpen, setModalOpen] = useState(false);
  const storeDo = st.do as unknown as { [key: string]: (...args: any[]) => Promise<void> };
  const { refName: modelName } = slice;
  const names = modelNames(modelName);
  const model = l(`${modelName}.modelName` as "base.new");
  const removeModel = async (id: string, { onError }: ErrorReportOption = {}) => {
    await storeDo[names.removeModel](id, { onError, modal });
    msg.success("base.removeSuccess", { data: { model } });
    setModalOpen(false);
    if (!redirect) return;
    if (redirect === "back") router.back();
    else router.push(redirect);
  };
  // `typeNameToRemove` gates a person behind retyping the name; a one-click approval card is no such gate, so no tool.
  const removeTool = useRowVerbTool("remove", modelName, typeNameToRemove ? null : names.removeModel, (id) =>
    removeModel(id),
  );
  const openerRef = useRef<HTMLDivElement>(null);
  const pressable = usePressable(openerRef);
  useFocusHandOver(openerRef);
  const openerClass = children !== undefined ? "cursor-pointer" : trigger ? "contents" : "inline size-full";
  const nameLabel = l("base.nameOfModel", { model });
  return (
    <>
      <div
        {...pressable}
        ref={openerRef}
        className={cn(classOfPressable(openerClass, !!pressable), className)}
        {...agentAttrs(removeTool)}
        onClick={(e) => {
          e.stopPropagation();
          setModalOpen(true);
        }}
      >
        {children !== undefined
          ? children
          : (trigger ?? (
              <div className="flex size-full cursor-pointer flex-nowrap items-center justify-center gap-2 whitespace-nowrap text-destructive">
                <AiOutlineDelete /> {l("base.remove")}
              </div>
            ))}
      </div>
      <Modal
        open={modalOpen}
        onCancel={() => {
          setModalOpen(false);
        }}
        title={title ?? <div className="text-lg font-bold text-destructive">{l("base.removeModel", { model })}</div>}
        bodyClassName={irreversible ? "border-destructive" : undefined}
        action={
          action ?? (
            <Button
              variant={irreversible ? "destructive" : "warning"}
              className="w-full"
              disabled={typeNameToRemove && repeatName !== name}
              onClick={async (e, { onError }) => {
                await removeModel(modelId, { onError });
              }}
            >
              {confirmLabel ?? l(irreversible ? "base.removeModel" : "base.yesRemove", { model })}
            </Button>
          )
        }
      >
        {description ??
          (irreversible || typeNameToRemove ? (
            <div className="py-4">
              {l("base.sureToRemove", { model, name })}
              {irreversible ? (
                <>
                  <br />
                  {l("base.irreversibleOps")}
                </>
              ) : null}
              {typeNameToRemove ? (
                <>
                  <br />
                  {l("base.typeNameToRemove", { model, name })}
                </>
              ) : null}
            </div>
          ) : (
            <div className="flex w-full items-center justify-center">{l("base.sureToRemove", { model, name })}</div>
          ))}
        {typeNameToRemove ? (
          <input
            className={inputRecipe({}, "text-center")}
            aria-label={nameLabel}
            placeholder={nameLabel}
            value={repeatName}
            onChange={(e) => {
              setRepeatName(e.target.value);
            }}
          />
        ) : null}
      </Modal>
    </>
  );
}
