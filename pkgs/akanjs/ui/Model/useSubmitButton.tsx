"use client";
import { cn, router, type usePage } from "akanjs/client";
import { lowerlize, modelNames, type TextData } from "akanjs/common";
import type { SliceMeta } from "akanjs/fetch";
import { type CreateOption, type ErrorReportOption, st } from "akanjs/store";
import { type ReactNode, useMemo, useRef, useState } from "react";
import { AiOutlinePlus, AiOutlineSave } from "react-icons/ai";

import { heldBackOf } from "../../store/heldBack";
import { agentAttrs } from "../agentAttrs";
import { Button } from "../Button";
import { modelStateNow, namedStore, useModelState } from "../namedStore";

interface SubmitButtonOptions<Full extends { id: string }> {
  slice: SliceMeta;
  l: ReturnType<typeof usePage>["l"];
  type: "modal" | "form" | "empty";
  disabled?: boolean;
  modelFormId: string | null;
  submitText?: ReactNode;
  submitClassName?: string;
  submitOption?: CreateOption<Full>;
  renderSubmit?: boolean | ((arg: any) => ReactNode);
  onSubmit?: string | ((model: Full) => void);
  /** Given for the form a page brings, which a reset brings again instead of closing it. */
  bringSaved?: (saved: Full, typed: object) => void;
}

export const useSubmitButton = <Full extends { id: string }>({ slice, ...options }: SubmitButtonOptions<Full>) => {
  const { type, disabled, modelFormId, renderSubmit } = options;
  const { refName, sliceName } = slice;
  const names = useMemo(() => modelNames(lowerlize(refName)), []);
  //? The button stays one component, which keeps its focus, while its text or its language changes around it.
  const given = useRef(options);
  given.current = options;
  const drawnBy = renderSubmit === false ? "nobody" : typeof renderSubmit === "function" ? "app" : "form";
  return useMemo<() => ReactNode>(
    () =>
      drawnBy === "nobody"
        ? () => <></>
        : drawnBy === "app"
          ? () => {
              const form = namedStore.use[names.modelForm]() as Full;
              const { renderSubmit } = given.current;
              return typeof renderSubmit === "function" ? renderSubmit(form) : null;
            }
          : () => {
              const { l, submitText, submitClassName, submitOption, onSubmit, bringSaved } = given.current;
              const bringAgain = onSubmit === "reset" ? bringSaved : undefined;
              const modelSubmit = useModelState(names, "modelSubmit");
              const isUploading = Object.keys(useModelState(names, "modelFormUploading", { agent: false })).length > 0;
              const isBlocked = modelSubmit.disabled || isUploading || !!disabled;
              //? A browser takes the focus from a button as it is disabled, and a form brought again has nothing to save yet.
              const [isFocused, setIsFocused] = useState(false);
              const isHeld = !!bringAgain && isBlocked && isFocused;
              const handleSubmit = async ({ onError }: ErrorReportOption = {}) => {
                await namedStore.do[names.submitModel]({
                  ...submitOption,
                  sliceName,
                  onFormSaved: bringAgain,
                  onError: (error: string, data?: TextData) => {
                    onError?.(error, data);
                    submitOption?.onError?.(error, data);
                  },
                  onSuccess: (model: Full) => {
                    if (typeof onSubmit === "function") onSubmit(model);
                    void submitOption?.onSuccess?.(model);
                    if (onSubmit === "back") router.back();
                    else if (onSubmit === "reset") {
                      if (!bringAgain) void namedStore.do[names.resetModel]();
                    } else if (typeof onSubmit === "string")
                      router.replace(onSubmit.replace(new RegExp(`\\[${names.modelId}\\]`, "g"), model.id));
                  },
                });
              };
              const submitModel = st
                .tool(names.submitModel, {
                  guard: () => !isBlocked || heldBackOf(names.model, modelStateNow(names, "modelForm")),
                })
                .desc(`Save the ${names.model} the open form holds.`)
                .exec(() => handleSubmit());
              return (
                <Button
                  {...agentAttrs(submitModel)}
                  className={cn(
                    "w-full gap-2",
                    type === "modal" ? "leading-tight whitespace-normal" : "mt-4",
                    submitClassName,
                    isHeld && "pointer-events-none opacity-50",
                  )}
                  disabled={isBlocked && !isHeld}
                  {...(isHeld ? { "aria-disabled": true } : {})}
                  {...(bringAgain
                    ? { onFocus: () => void setIsFocused(true), onBlur: () => void setIsFocused(false) }
                    : {})}
                  onClick={
                    isHeld
                      ? undefined
                      : async (e, { onError }) => {
                          await handleSubmit({ onError });
                        }
                  }
                >
                  {modelFormId ? <AiOutlineSave /> : <AiOutlinePlus />}
                  {submitText ??
                    l(modelFormId ? "base.updateModel" : "base.createModel", {
                      model: l._(`${names.model}.modelName`),
                    })}
                </Button>
              );
            },
    [disabled, modelFormId, type, drawnBy],
  );
};
