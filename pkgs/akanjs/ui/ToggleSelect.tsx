"use client";
import { cn, usePage } from "akanjs/client";
import { type ComponentType, createElement, Fragment, type ReactNode, useId } from "react";

import { buttonRecipe } from "./Button";
import { type ControlNameProps, createOverridableControl, joinIds, useControlName } from "./controlName";
import { InvalidMessage, invalidMessageOf } from "./Input";
import { useUiOverride, useUiRecipe } from "./UiOverride";

const selectedCls = "border-transparent bg-primary text-primary-foreground hover:bg-primary/90";

export interface ToggleSelectProps<I extends string | number | boolean | null> extends ControlNameProps {
  className?: string;
  btnClassName?: string;
  items: string[] | number[] | { label: string; value: I; disabled?: boolean }[];
  value: I;
  nullable: boolean;
  validate: (value: I) => boolean | string;
  onChange: (value: I, idx: number) => void;
  onClear?: () => void;
  disabled?: boolean;
  /** Draws one cell. `onToggle` is the cell's own action — put it on the button the cell renders, with
   *  `aria-pressed={selected}` so a screen reader hears the choice. */
  renderItem?: (
    item: { label: string; value: I; disabled?: boolean },
    state: { selected: boolean; disabled: boolean; onToggle: () => void },
  ) => ReactNode;
}
const DefaultToggleSelect = <I extends string | number | boolean | null>({
  className,
  btnClassName,
  items,
  nullable,
  validate,
  value,
  onChange,
  onClear,
  disabled,
  renderItem,
  "aria-label": ariaLabel,
  "aria-labelledby": labelledBy,
  "aria-describedby": describedBy,
}: ToggleSelectProps<I>) => {
  const { l } = usePage();
  const messageId = useId();
  const toggleBtn = (useUiRecipe("button") ?? buttonRecipe)({ variant: "outline", size: "sm" });
  const validateResult = value !== null ? validate(value) : false;
  const invalidMessage = invalidMessageOf(
    value === null || (typeof value === "string" && !value.length),
    validateResult,
    l,
  );
  const options = items.map(
    (item) =>
      (typeof item === "string" || typeof item === "number" ? { label: item.toString(), value: item } : item) as {
        label: string;
        value: I;
        disabled?: boolean;
      },
  );
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      aria-labelledby={labelledBy}
      aria-describedby={joinIds(describedBy, invalidMessage && messageId)}
      className={cn(
        "relative flex w-full flex-wrap items-center gap-1 rounded-box border border-border p-2",
        className,
      )}
    >
      {options.map((option, idx: number) => {
        const isSelected = value === option.value;
        const isDisabled = (disabled ?? false) || (option.disabled ?? false);
        const onToggle = () => {
          if (nullable && isSelected) onClear?.();
          else onChange(option.value, idx);
        };
        return renderItem ? (
          <Fragment key={idx}>{renderItem(option, { selected: isSelected, disabled: isDisabled, onToggle })}</Fragment>
        ) : (
          <button
            type="button"
            key={idx}
            aria-pressed={isSelected}
            disabled={isDisabled}
            className={cn(toggleBtn, isSelected && selectedCls, isDisabled && "cursor-not-allowed", btnClassName)}
            onClick={onToggle}
          >
            {option.label}
          </button>
        );
      })}
      <InvalidMessage id={messageId} message={invalidMessage} />
    </div>
  );
};

export interface MultiProps extends ControlNameProps {
  className?: string;
  btnClassName?: string;
  items: string[] | number[] | { label: string; value: string | number; disabled?: boolean }[];
  value: string[] | number[];
  nullable: boolean;
  validate: (value: string[] | number[]) => boolean | string;
  onChange: (value: string[] | number[]) => void;
  disabled?: boolean;
}
const DefaultMulti = ({
  className,
  btnClassName,
  items,
  nullable,
  validate,
  value,
  onChange,
  disabled,
  "aria-label": ariaLabel,
  "aria-labelledby": labelledBy,
  "aria-describedby": describedBy,
}: MultiProps) => {
  const { l } = usePage();
  const messageId = useId();
  const toggleBtn = (useUiRecipe("button") ?? buttonRecipe)({ variant: "outline", size: "sm" });
  const validateResult = validate(value);
  const invalidMessage = invalidMessageOf(!value.length, validateResult, l);
  const options = items.map(
    (item) =>
      (typeof item === "string" || typeof item === "number" ? { label: item.toString(), value: item } : item) as {
        label: string;
        value: string | number;
        disabled?: boolean;
      },
  );
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      aria-labelledby={labelledBy}
      aria-describedby={joinIds(describedBy, invalidMessage && messageId)}
      className={cn(
        "relative flex w-full flex-wrap items-center gap-1 rounded-box border border-border p-2",
        className,
      )}
    >
      {options.map((option, idx) => {
        const isSelected = (value as string[]).includes(option.value as string);
        const isDisabled = (disabled ?? false) || (option.disabled ?? false);
        return (
          <button
            type="button"
            key={idx}
            aria-pressed={isSelected}
            disabled={isDisabled}
            className={cn(toggleBtn, isSelected && selectedCls, isDisabled && "cursor-not-allowed", btnClassName)}
            onClick={() => {
              onChange(
                isSelected
                  ? (value.filter((i) => i !== option.value) as string[])
                  : ([...value, option.value].sort(
                      (a, b) =>
                        options.findIndex((o) => o.value === a) -
                        items.findIndex((o) => (o as { label: string; value: string }).value === b),
                    ) as string[]),
              );
            }}
          >
            {option.label}
          </button>
        );
      })}
      <InvalidMessage id={messageId} message={invalidMessage} />
    </div>
  );
};
// Written out rather than `createOverridable`, so `<ToggleSelect<Status> …/>` still infers.
const ToggleSelectBase = <I extends string | number | boolean | null>(props: ToggleSelectProps<I>) => {
  const Override = useUiOverride("ToggleSelect");
  const Impl = (Override ?? DefaultToggleSelect) as unknown as ComponentType<ToggleSelectProps<I>>;
  return createElement(Impl, { ...props, ...useControlName(props) });
};

export const ToggleSelect = Object.assign(ToggleSelectBase, {
  Multi: createOverridableControl("ToggleSelectMulti", DefaultMulti),
});
