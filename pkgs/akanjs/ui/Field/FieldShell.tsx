"use client";
import { cn } from "akanjs/client";
import { type InputHTMLAttributes, type ReactNode, useId } from "react";
import type { agentAttrs } from "../agentAttrs";
import { FieldNamingProvider, useFieldNaming } from "../controlName";
import { Label, labelIdsOf } from "./Label";

export interface FieldNameProps {
  /** Names the field for a screen reader when it draws no `label`. */
  "aria-label"?: string;
}

/** What a browser fills a field in by, and the keyboard a phone opens for it. */
export type FieldInputProps = Pick<
  InputHTMLAttributes<HTMLInputElement>,
  "autoComplete" | "name" | "inputMode" | "enterKeyHint"
>;

interface FieldNamingSetup extends FieldNameProps {
  label?: ReactNode;
  desc?: ReactNode;
  unit?: ReactNode;
  required?: boolean;
}

/** The label's id, the hidden description, and what the controls inside take their name from. */
export const useFieldLabel = ({ label, desc, unit, required, "aria-label": ariaLabel }: FieldNamingSetup) => {
  const labelId = useId();
  const descId = useId();
  const outer = useFieldNaming();
  //? Text only: anything else would mount twice, once here and once in the label's tooltip.
  const isDescribed = !!label && (typeof desc === "string" || typeof desc === "number") && desc !== "";
  const own = ariaLabel
    ? { label: ariaLabel }
    : label
      ? { labelledBy: labelIdsOf(labelId, unit), describedBy: isDescribed ? descId : undefined }
      : outer;
  return {
    labelId,
    naming: { ...own, required },
    description: isDescribed ? (
      <span id={descId} hidden>
        {desc}
      </span>
    ) : null,
    groupProps: {
      role: own.label || own.labelledBy ? "group" : undefined,
      "aria-label": own.label,
      "aria-labelledby": own.labelledBy,
      "aria-describedby": own.describedBy,
    },
  };
};

export interface FieldShellProps extends FieldNamingSetup {
  className?: string;
  labelClassName?: string;
  nullable?: boolean;
  /** For a field drawn with several controls: a reader hears the label once, on the way in. */
  group?: boolean;
  /** The `id` of the field's one control, which a press on the label then goes to. */
  htmlFor?: string;
  attrs?: ReturnType<typeof agentAttrs>;
  children?: ReactNode;
}
/** Draws a field's label and description, and names whichever control is in it with them. */
export const FieldShell = ({
  className,
  labelClassName,
  label,
  desc,
  unit,
  nullable,
  required,
  group,
  htmlFor,
  attrs,
  children,
  "aria-label": ariaLabel,
}: FieldShellProps) => {
  const { labelId, naming, description, groupProps } = useFieldLabel({
    label,
    desc,
    unit,
    required,
    "aria-label": ariaLabel,
  });
  return (
    <div {...attrs} {...(group ? groupProps : null)} className={cn("flex flex-col", className)}>
      {label ? (
        <Label
          id={labelId}
          htmlFor={htmlFor}
          className={labelClassName}
          nullable={nullable}
          label={label}
          desc={desc}
          unit={unit}
        />
      ) : null}
      {description}
      <FieldNamingProvider value={naming}>{children}</FieldNamingProvider>
    </div>
  );
};
