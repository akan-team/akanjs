"use client";
import { cn, router, type usePage } from "akanjs/client";
import { lowerlize, modelNames, type TextData } from "akanjs/common";
import type { SliceMeta } from "akanjs/fetch";
import { type CreateOption, type ErrorReportOption, st } from "akanjs/store";
import { type ReactNode, useMemo } from "react";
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
}

export const useSubmitButton = <Full extends { id: string }>({
  slice,
  l,
  type,
  disabled,
  modelFormId,
  submitText,
  submitClassName,
  submitOption,
  renderSubmit,
  onSubmit,
}: SubmitButtonOptions<Full>) => {
  const { refName, sliceName } = slice;
  const names = useMemo(() => modelNames(lowerlize(refName)), []);
  return useMemo<() => ReactNode>(
    () =>
      renderSubmit === false
        ? () => <></>
        : typeof renderSubmit === "function"
          ? () => renderSubmit(namedStore.use[names.modelForm]() as Full)
          : () => {
              const modelSubmit = useModelState(names, "modelSubmit");
              const isUploading = Object.keys(useModelState(names, "modelFormUploading", { agent: false })).length > 0;
              const isBlocked = modelSubmit.disabled || isUploading || !!disabled;
              const handleSubmit = async ({ onError }: ErrorReportOption = {}) => {
                await namedStore.do[names.submitModel]({
                  ...submitOption,
                  sliceName,
                  onError: (error: string, data?: TextData) => {
                    onError?.(error, data);
                    submitOption?.onError?.(error, data);
                  },
                  onSuccess: (model: Full) => {
                    if (typeof onSubmit === "function") onSubmit(model);
                    void submitOption?.onSuccess?.(model);
                    if (onSubmit === "back") router.back();
                    else if (onSubmit === "reset") void namedStore.do[names.resetModel]();
                    else if (typeof onSubmit === "string")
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
                  )}
                  disabled={isBlocked}
                  onClick={async (e, { onError }) => {
                    await handleSubmit({ onError });
                  }}
                >
                  {modelFormId ? <AiOutlineSave /> : <AiOutlinePlus />}
                  {submitText ??
                    l(modelFormId ? "base.updateModel" : "base.createModel", {
                      model: l._(`${names.model}.modelName`),
                    })}
                </Button>
              );
            },
    [disabled, modelFormId, type],
  );
};
