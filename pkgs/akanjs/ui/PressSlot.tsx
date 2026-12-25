"use client";
import { type HTMLAttributes, useRef } from "react";
import { classOfPressable, usePressable } from "./focusables";

interface PressSlotProps extends HTMLAttributes<HTMLDivElement> {
  label?: string;
}

/** Runs `onClick` for a press on whatever the caller put in it; with no control of its own in it, the slot is the button. */
export const PressSlot = ({ label, className = "contents", children, ...props }: PressSlotProps) => {
  const ref = useRef<HTMLDivElement>(null);
  const pressable = usePressable(ref);
  return (
    <div
      {...props}
      {...pressable}
      ref={ref}
      aria-label={pressable ? label : undefined}
      className={classOfPressable(className, !!pressable)}
    >
      {children}
    </div>
  );
};
