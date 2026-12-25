"use client";
import { type ComponentType, createElement, type ReactNode, useContext, useId } from "react";
import { sharedContext } from "../client/sharedContext";
import { type AkanUiOverrides, createOverridable } from "./UiOverride";

/** What a screen reader says of a control. A `Field` around it fills these in; a control outside one is given a name. */
export interface ControlNameProps {
  "aria-label"?: string;
  /** The id of an element already on the page that says the name. */
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
  "aria-required"?: boolean | "true" | "false";
}

interface FieldNaming {
  label?: string;
  labelledBy?: string;
  describedBy?: string;
  required?: boolean;
}

const FieldNamingContext = /* @__PURE__ */ sharedContext<FieldNaming>("fieldNaming", {});

/** Hands a field's label, description and "required" down to whichever control is drawn in it. */
export const FieldNamingProvider = FieldNamingContext.Provider;

/** For a surface that opens out of a field: what it holds is not the field's control. */
export const noFieldNaming: FieldNaming = {};

export const useFieldNaming = () => useContext(FieldNamingContext);

export const joinIds = (...lists: (string | null | undefined | false)[]) =>
  [...new Set(lists.flatMap((ids) => (ids ? ids.split(" ") : [])))].join(" ") || undefined;

/** One control's own name when it was given any, else its field's; its description and "required" join the field's. */
export const useControlName = (own: ControlNameProps): ControlNameProps => {
  const field = useFieldNaming();
  const isNamed = !!(own["aria-label"] || own["aria-labelledby"]);
  return {
    "aria-label": isNamed ? own["aria-label"] : field.label,
    "aria-labelledby": isNamed ? own["aria-labelledby"] : field.labelledBy,
    "aria-describedby": joinIds(own["aria-describedby"], field.describedBy),
    "aria-required": own["aria-required"] ?? (field.required || undefined),
  };
};

/** `createOverridable` for a control: what the field around it says reaches a replacement as plain props too. */
export const createOverridableControl = <K extends keyof AkanUiOverrides>(
  slot: K,
  Default: AkanUiOverrides[K],
): AkanUiOverrides[K] => {
  const Overridable = createOverridable(slot, Default) as unknown as ComponentType<ControlNameProps>;
  const Named = (props: ControlNameProps) => createElement(Overridable, { ...props, ...useControlName(props) });
  return Named as unknown as AkanUiOverrides[K];
};

interface FieldPartProps {
  word: string;
  /** The element that shows the word; left out, the word is there for a screen reader alone. */
  wordId?: string;
  children: ReactNode;
}

/** One of the several controls a field is drawn with. Its word follows the field's name: "Period Start". */
export const FieldPart = ({ word, wordId, children }: FieldPartProps) => {
  const field = useFieldNaming();
  const hiddenId = useId();
  const naming = field.label
    ? { ...field, label: `${field.label} ${word}` }
    : { ...field, labelledBy: joinIds(field.labelledBy, wordId ?? hiddenId) };
  return (
    <FieldNamingContext.Provider value={naming}>
      {wordId || field.label ? null : (
        <span id={hiddenId} hidden>
          {word}
        </span>
      )}
      {children}
    </FieldNamingContext.Provider>
  );
};
