"use client";
import { cn, usePage } from "akanjs/client";
import { capitalize } from "akanjs/common";
import { type ReactNode, useRef } from "react";
import { BiHelpCircle } from "react-icons/bi";
import { Tooltip } from "../Tooltip";

const Help = ({ desc }: { desc: ReactNode }) => {
  const { l } = usePage();
  const isOpen = useRef(false);
  return (
    <Tooltip content={desc} variant="info" side="right">
      <button
        type="button"
        aria-label={l("base.help")}
        className="rounded-full"
        onPointerDown={({ currentTarget }) => {
          isOpen.current = document.activeElement === currentTarget;
        }}
        //? The tooltip follows the focus. Safari gives a pressed button none, and a press beside one does not take it.
        onClick={({ currentTarget }) => {
          if (isOpen.current) currentTarget.blur();
          else currentTarget.focus();
          isOpen.current = false;
        }}
        onFocus={({ currentTarget }) => {
          const leave = ({ target }: Event) => {
            if (!currentTarget.contains(target as Node)) currentTarget.blur();
          };
          document.addEventListener("pointerdown", leave);
          currentTarget.addEventListener("blur", () => document.removeEventListener("pointerdown", leave), {
            once: true,
          });
        }}
      >
        <BiHelpCircle />
      </button>
    </Tooltip>
  );
};

export interface LabelProps {
  className?: string;
  /** Put on the words alone, for a control to take its name from; {@link labelIdsOf} lists every part of the name. */
  id?: string;
  /** The `id` of the control the words are pressed for. */
  htmlFor?: string;
  label: ReactNode;
  desc?: ReactNode;
  unit?: ReactNode;
  nullable?: boolean;
  mode?: "view" | "edit";
}
export const Label = ({ className, id, htmlFor, label, desc, unit, nullable, mode = "edit" }: LabelProps) => {
  const { l } = usePage();
  const Words = (htmlFor ? "label" : "span") as "label";
  return (
    <span className={cn("flex shrink-0 items-center gap-1", className)}>
      <Words id={id} htmlFor={htmlFor} className={typeof label === "string" ? undefined : "contents"}>
        {typeof label === "string" ? capitalize(label) : label}
      </Words>
      {unit ? (
        <span id={id && unitIdOf(id)} className="animate-fadeIn">
          {" "}
          ({unit})
        </span>
      ) : null}
      {desc ? <Help desc={desc} /> : null}
      {nullable ? (
        <span className="text-sm text-muted-foreground">{l.trans({ en: "(optional)", ko: "(선택)" })}</span>
      ) : null}
    </span>
  );
};

const unitIdOf = (id: string) => `${id}-unit`;

export const labelIdsOf = (id: string, unit?: ReactNode) => (unit ? `${id} ${unitIdOf(id)}` : id);
