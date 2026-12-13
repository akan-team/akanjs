"use client";
import { cn } from "akanjs/client";
import type { ReactNode } from "react";
import type { agentAttrs } from "../agentAttrs";
import { Label } from "./Label";

interface FieldShellProps {
  className?: string;
  labelClassName?: string;
  label?: ReactNode;
  desc?: ReactNode;
  unit?: ReactNode;
  nullable?: boolean;
  attrs?: ReturnType<typeof agentAttrs>;
  children?: ReactNode;
}
export const FieldShell = ({
  className,
  labelClassName,
  label,
  desc,
  unit,
  nullable,
  attrs,
  children,
}: FieldShellProps) => (
  <div {...attrs} className={cn("flex flex-col", className)}>
    {label ? <Label className={labelClassName} nullable={nullable} label={label} desc={desc} unit={unit} /> : null}
    {children}
  </div>
);
