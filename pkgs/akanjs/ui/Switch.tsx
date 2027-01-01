"use client";
import { cn } from "akanjs/client";
import { useFieldTool } from "akanjs/store";
import { useState } from "react";
import { agentAttrs } from "./agentAttrs";
import { type ControlNameProps, useControlName } from "./controlName";

export interface SwitchProps extends ControlNameProps {
  checked?: boolean;
  defaultChecked?: boolean;
  disabled?: boolean;
  onChange?: (checked: boolean) => void;
  className?: string;
  /** The checked-state fill. */
  variant?: "primary" | "accent" | "success";
}

const onClass = {
  primary: "data-[state=checked]:bg-primary",
  accent: "data-[state=checked]:border-muted-foreground data-[state=checked]:bg-accent",
  success: "data-[state=checked]:bg-success",
};

export const Switch = ({
  checked,
  defaultChecked,
  disabled,
  onChange,
  className,
  variant = "primary",
  ...own
}: SwitchProps) => {
  useFieldTool(onChange, { disabled });
  const naming = useControlName(own);
  const [internal, setInternal] = useState(defaultChecked ?? false);
  const isControlled = checked !== undefined;
  const isChecked = isControlled ? checked : internal;
  const state = isChecked ? "checked" : "unchecked";
  return (
    <button
      {...naming}
      {...agentAttrs(onChange)}
      type="button"
      role="switch"
      aria-checked={isChecked}
      disabled={disabled}
      data-state={state}
      onClick={() => {
        if (disabled) return;
        const next = !isChecked;
        if (!isControlled) setInternal(next);
        onChange?.(next);
      }}
      className={cn(
        "inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border border-muted-foreground bg-muted transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:border-transparent",
        onClass[variant],
        className,
      )}
    >
      <span
        data-state={state}
        className={cn(
          "pointer-events-none block size-5 translate-x-0.5 rounded-full bg-muted-foreground shadow transition data-[state=checked]:translate-x-[22px] data-[state=checked]:bg-background",
          variant === "accent" && "border border-muted-foreground",
        )}
      />
    </button>
  );
};
