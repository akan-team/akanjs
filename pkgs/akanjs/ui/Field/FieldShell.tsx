"use client";
import { cn } from "akanjs/client";
import { type ReactNode, useId } from "react";
import type { agentAttrs } from "../agentAttrs";
import { FieldNamingProvider, useFieldNaming } from "../controlName";
import { Label, labelIdsOf } from "./Label";

export interface FieldNameProps {
  /** Names the field for a screen reader when it draws no `label`. */
  "aria-label"?: string;
}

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
        <Label id={labelId} className={labelClassName} nullable={nullable} label={label} desc={desc} unit={unit} />
      ) : null}
      {description}
      <FieldNamingProvider value={naming}>{children}</FieldNamingProvider>
    </div>
  );
};
