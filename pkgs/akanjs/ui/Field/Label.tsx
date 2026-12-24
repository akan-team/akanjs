"use client";
import { cn, usePage } from "akanjs/client";
import { capitalize } from "akanjs/common";
import type { ReactNode } from "react";
import { BiHelpCircle } from "react-icons/bi";
import { Tooltip } from "../Tooltip";

export interface LabelProps {
  className?: string;
  /** Put on the words alone, for a control to take its name from; {@link labelIdsOf} lists every part of the name. */
  id?: string;
  label: ReactNode;
  desc?: ReactNode;
  unit?: ReactNode;
  nullable?: boolean;
  mode?: "view" | "edit";
}
export const Label = ({ className, id, label, desc, unit, nullable, mode = "edit" }: LabelProps) => {
  const { l } = usePage();
  return (
    <span className={cn("flex shrink-0 items-center gap-1", className)}>
      {typeof label === "string" ? (
        <span id={id}>{capitalize(label)}</span>
      ) : (
        <span id={id} className="contents">
          {label}
        </span>
      )}
      {unit ? (
        <span id={id && unitIdOf(id)} className="animate-fadeIn">
          {" "}
          ({unit})
        </span>
      ) : null}
      {desc ? (
        <Tooltip content={desc} variant="info" side="right">
          <button type="button" aria-label={l("base.help")} className="rounded-full">
            <BiHelpCircle />
          </button>
        </Tooltip>
      ) : null}
      {nullable ? (
        <span className="text-sm text-muted-foreground">{l.trans({ en: "(optional)", ko: "(선택)" })}</span>
      ) : null}
    </span>
  );
};

const unitIdOf = (id: string) => `${id}-unit`;

export const labelIdsOf = (id: string, unit?: ReactNode) => (unit ? `${id} ${unitIdOf(id)}` : id);
