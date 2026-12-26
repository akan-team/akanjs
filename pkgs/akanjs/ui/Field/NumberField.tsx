"use client";
import { cn, usePage } from "akanjs/client";
import { useFieldTool } from "akanjs/store";
import { type ReactNode, useId } from "react";
import { agentAttrs } from "../agentAttrs";
import { FieldPart } from "../controlName";
import { Input } from "../Input";
import { isNumber, keypadOf } from "../typedNumber";
import { type FieldInputProps, type FieldNameProps, FieldShell } from "./FieldShell";

export interface NumberProps extends FieldNameProps, FieldInputProps {
  label?: string;
  desc?: string;
  className?: string;
  value: number | null;
  placeholder?: string;
  nullable?: boolean;
  disabled?: boolean;
  min?: number;
  max?: number;
  unit?: string;
  labelClassName?: string;
  inputClassName?: string;
  /** An emptied field hands over `null` when it is `nullable`, else `NaN`, which no required number is saved with. */
  onChange: (value: number) => void;
  transform?: (value: number) => number;
  validate?: (text: number) => boolean | string;
  onPressEnter?: () => void;
  formatter?: (value: string) => string;
  parser?: (value: string) => string;
}
export const Number = ({
  label,
  desc,
  labelClassName,
  className,
  value,
  onChange,
  placeholder,
  nullable,
  disabled,
  min,
  max,
  transform = (v) => v,
  validate,
  onPressEnter,
  inputClassName,
  unit,
  formatter,
  parser,
  autoComplete,
  name,
  inputMode,
  enterKeyHint,
  "aria-label": ariaLabel,
}: NumberProps) => {
  useFieldTool(onChange, { transform, disabled });
  const { l } = usePage();
  const controlId = useId();
  return (
    <FieldShell
      aria-label={ariaLabel}
      htmlFor={controlId}
      className={className}
      labelClassName={labelClassName}
      label={label}
      desc={desc}
      unit={unit}
      nullable={nullable}
      required={!nullable}
    >
      <Input.Number
        {...agentAttrs(onChange)}
        id={controlId}
        autoComplete={autoComplete}
        name={name}
        inputMode={inputMode}
        enterKeyHint={enterKeyHint}
        min={min}
        max={max}
        value={value}
        nullable={nullable}
        formatter={formatter}
        parser={parser}
        placeholder={placeholder}
        onChange={(value) => {
          const next = transform(value ?? NaN);
          const isEmptied = nullable && value === null && !isNumber(next);
          onChange(isEmptied ? (null as unknown as number) : next);
        }}
        disabled={disabled}
        className={cn("w-full", "")}
        inputClassName={cn("w-full", inputClassName)}
        validate={(value) => {
          if (min !== undefined && (value as number) < min) return l("base.numberTooSmallError", { min });
          else if (max !== undefined && (value as number) > max) return l("base.numberTooBigError", { max });
          else return validate?.(value as number) ?? true;
        }}
        onPressEnter={onPressEnter}
      />
    </FieldShell>
  );
};

export interface DoubleNumberProps extends FieldNameProps {
  label?: string;
  desc?: string;
  labelClassName?: string;
  className?: string;
  value: [number, number] | null;
  inputClassName?: string;
  placeholder?: string;
  nullable?: boolean;
  disabled?: boolean;
  min?: [number, number] | null;
  max?: [number, number] | null;
  separator?: ReactNode | string;
  onChange: (value: [number, number]) => void;
  transform?: (value: number) => number;
  validate?: (text: number) => boolean | string;
  onPressEnter?: () => void;
}
export const DoubleNumber = ({
  label,
  desc,
  labelClassName,
  className,
  value,
  placeholder,
  nullable,
  disabled,
  min,
  max,
  inputClassName,
  separator,
  onChange,
  transform = (v) => v,
  validate,
  onPressEnter,
  "aria-label": ariaLabel,
}: DoubleNumberProps) => {
  useFieldTool(onChange, { transform, disabled });
  const { l } = usePage();
  return (
    <FieldShell
      group
      aria-label={ariaLabel}
      attrs={agentAttrs(onChange)}
      className={className}
      labelClassName={labelClassName}
      label={label}
      desc={desc}
      nullable={nullable}
      required={!nullable}
    >
      <div className="flex items-center gap-2">
        <FieldPart word="1">
          <Input.Number
            inputMode={keypadOf(min?.[0])}
            value={value ? value[0] : 0}
            nullable={nullable}
            placeholder={placeholder}
            onChange={(num) => {
              onChange([transform(num ?? NaN), value ? value[1] : 0]);
            }}
            disabled={disabled}
            className={cn("w-full", "")}
            inputClassName={cn("w-full focus:border-primary", inputClassName)}
            validate={(value) => {
              if (min && (value as number) < min[0]) return l("base.numberTooSmallError", { min: min[0] });
              else if (max && (value as number) > max[0]) return l("base.numberTooBigError", { max: max[0] });
              else return validate?.(value as number) ?? true;
            }}
            onPressEnter={onPressEnter}
          />
        </FieldPart>
        {separator}
        <FieldPart word="2">
          <Input.Number
            inputMode={keypadOf(min?.[1])}
            value={value ? value[1] : 0}
            nullable={nullable}
            placeholder={placeholder}
            onChange={(num) => {
              onChange([value ? value[0] : 0, transform(num ?? NaN)]);
            }}
            disabled={disabled}
            className={cn("w-full", "")}
            inputClassName={cn("w-full focus:border-primary", inputClassName)}
            validate={(value) => {
              if (min && (value as number) < min[1]) return l("base.numberTooSmallError", { min: min[1] });
              else if (max && (value as number) > max[1]) return l("base.numberTooBigError", { max: max[1] });
              else return validate?.(value as number) ?? true;
            }}
            onPressEnter={onPressEnter}
          />
        </FieldPart>
      </div>
    </FieldShell>
  );
};
