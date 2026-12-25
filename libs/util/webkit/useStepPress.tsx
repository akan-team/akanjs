"use client";
import { useEffect, useRef, useState } from "react";
import { tellTyped } from "./tellTyped";

interface StepPressOptions<Field extends string> {
  lacks: { readonly [field in Field]: string | null };
  onGo: () => unknown;
}

export const useStepPress = <Field extends string>({ lacks, onGo }: StepPressOptions<Field>) => {
  const formRef = useRef<HTMLFormElement>(null);
  const isGoing = useRef(false);
  const [pressNum, setPressNum] = useState(0);
  const [told, setTold] = useState<{ field: Field; text: string } | null>(null);
  const [isSending, setIsSending] = useState(false);
  useEffect(() => tellTyped(formRef.current), []);
  //? A press is answered one render later: only then does the store hold the words `tellTyped` told it.
  useEffect(() => {
    if (!pressNum || isGoing.current) return;
    for (const field of Object.keys(lacks) as Field[]) {
      const text = lacks[field];
      if (!text) continue;
      setTold({ field, text });
      formRef.current?.querySelector<HTMLElement>(`[name="${field}"]`)?.focus();
      return;
    }
    const settle = () => {
      isGoing.current = false;
      setIsSending(false);
    };
    isGoing.current = true;
    setIsSending(true);
    void Promise.resolve(onGo()).then(settle, settle);
  }, [pressNum]);
  const isStill = !!told && lacks[told.field] === told.text;
  const said = (isStill ? { [told.field]: told.text } : {}) as { readonly [field in Field]?: string };
  return {
    said,
    isSending,
    form: {
      ref: formRef,
      noValidate: true,
      //? As `action`, not `onSubmit`: React keeps a press made before the page is alive and answers it then.
      //? Security: the form's address is then a `javascript:` one, so a password manager that sends the form past React
      //? writes no password into the page's own address.
      action: () => {
        tellTyped(formRef.current);
        setPressNum((num) => num + 1);
      },
    },
  };
};
