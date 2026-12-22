"use client";
import { cn, router, type usePage } from "akanjs/client";
import { lowerlize, modelNames } from "akanjs/common";
import type { SliceMeta } from "akanjs/fetch";
import { type CreateOption, st, type Submit } from "akanjs/store";
import { type ReactNode, useMemo } from "react";
import { AiOutlinePlus, AiOutlineSave } from "react-icons/ai";

import { agentAttrs } from "../agentAttrs";
import { Button } from "../Button";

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
  const storeUse = st.use as { [key: string]: (option?: { agent?: boolean }) => unknown };
  const storeDo = st.do as unknown as { [key: string]: (...args: any[]) => Promise<void> };
  return useMemo<() => ReactNode>(
    () =>
      renderSubmit === false
        ? () => <></>
        : typeof renderSubmit === "function"
          ? () => renderSubmit(storeUse[names.modelForm]() as Full)
          : () => {
              const modelSubmit = storeUse[names.modelSubmit]() as Submit;
              const isUploading =
                Object.keys(storeUse[names.modelFormUploading]({ agent: false }) as object).length > 0;
              const isBlocked = modelSubmit.disabled || isUploading || !!disabled;
              const handleSubmit = async ({ onError }: { onError?: (e: string) => void } = {}) => {
                await storeDo[names.submitModel]({
                  ...submitOption,
                  sliceName,
                  onError: (e: string) => {
                    onError?.(e);
                    submitOption?.onError?.(e);
                  },
                  onSuccess: (model: Full) => {
                    if (typeof onSubmit === "function") onSubmit(model);
                    void submitOption?.onSuccess?.(model);
                    if (onSubmit === "back") router.back();
                    else if (onSubmit === "reset") void storeDo[names.resetModel]();
                    else if (typeof onSubmit === "string")
                      router.replace(onSubmit.replace(new RegExp(`\\[${names.modelId}\\]`, "g"), model.id));
                  },
                });
              };
              const submitModel = st
                .tool(names.submitModel, {
                  guard: () => (isBlocked ? `The ${names.model} form is not ready to submit.` : true),
                })
                .desc(`Save the ${names.model} the open form holds.`)
                .exec(() => handleSubmit());
              return (
                <Button
                  {...agentAttrs(submitModel)}
                  className={cn("w-full gap-2", type !== "modal" && "mt-4", submitClassName)}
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
