"use client";
import { st, usePage } from "@libs/shared/client";
import type { SignStep } from "@libs/shared/common";
import { SignProblemNotes, useBusyUntilMoved } from "@libs/shared/webkit";
import { buttonRecipe } from "@libs/util/ui";
import { cn } from "akanjs/client";
import { type MouseEvent, type ReactNode, useEffect } from "react";
import { BiErrorCircle, BiLoaderAlt } from "react-icons/bi";

//? akanjs says this one in place of a sentence whose file did not come.
const lostSentence = "base.error.requestFailed";

interface SignProblemNoteProps {
  className?: string;
  steps: SignStep[];
}
export const SignProblemNote = ({ className, steps }: SignProblemNoteProps) => {
  const { l } = usePage();
  const problem = st.use.signProblem();
  useEffect(() => {
    st.do.setSignProblem(null);
  }, []);
  useEffect(() => SignProblemNotes.show(steps), [steps.join()]);
  if (!problem || !steps.includes(problem.step)) return null;
  const said = problem.key.includes(".error.") ? l._(problem.key, problem.data) : problem.key;
  const isSaid = said !== problem.key && said !== l._(lostSentence);
  return (
    <p
      role="alert"
      data-sign-problem
      className={cn("flex items-start gap-2 text-left text-sm break-keep text-destructive", className)}
    >
      <BiErrorCircle aria-hidden className="mt-px shrink-0 text-lg" />
      <span className="min-w-0 flex-1 wrap-anywhere">{isSaid ? said : l("user.signFailed")}</span>
    </p>
  );
};

interface SignButtonProps {
  id?: string;
  className?: string;
  step: SignStep;
  busyText?: string;
  form?: string;
  disabled?: boolean;
  onMouseDown?: (event: MouseEvent<HTMLButtonElement>) => void;
  onClick?: () => void;
  children: ReactNode;
}
export const SignButton = ({
  id,
  className,
  step,
  busyText,
  form,
  disabled = false,
  onMouseDown,
  onClick,
  children,
}: SignButtonProps) => {
  const { l } = usePage();
  const isBusy = useBusyUntilMoved(st.use.signBusy() === step);
  return (
    <button
      type={onClick ? "button" : "submit"}
      form={form}
      id={id}
      className={cn(buttonRecipe({ variant: "primary" }), className)}
      disabled={disabled || isBusy}
      aria-busy={isBusy || undefined}
      onMouseDown={onMouseDown}
      onClick={onClick}
    >
      {isBusy ? <BiLoaderAlt aria-hidden className="animate-spin text-xl" /> : null}
      {isBusy ? (busyText ?? l("user.signChecking")) : children}
    </button>
  );
};

interface SignNextProps {
  className?: string;
  step: SignStep;
  problemSteps?: SignStep[];
  form?: string;
  disabled?: boolean;
  onMouseDown?: (event: MouseEvent<HTMLButtonElement>) => void;
  onClick?: () => void;
}
export const SignNext = ({ step, problemSteps = [step], ...rest }: SignNextProps) => {
  const { l } = usePage();
  return (
    <>
      <SignProblemNote steps={problemSteps} />
      <SignButton step={step} {...rest}>
        {l("util.next")}
      </SignButton>
    </>
  );
};
