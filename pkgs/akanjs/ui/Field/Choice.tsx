"use client";
import { type EnumInstance, isEnum } from "akanjs/base";
import { usePage } from "akanjs/client";
import { useFieldTool } from "akanjs/store";
import { useId } from "react";
import { agentAttrs } from "../agentAttrs";
import { Switch as UiSwitch } from "../Switch";
import { ToggleSelect as UtilToggleSelect } from "../ToggleSelect";
import { type FieldNameProps, FieldShell } from "./FieldShell";

export interface SwitchProps extends FieldNameProps {
  label?: string;
  desc?: string;
  labelClassName?: string;
  className?: string;
  value: boolean | null;
  onChange: (value: boolean) => void;
  inputClassName?: string;
  onDesc?: string;
  offDesc?: string;
  disabled?: boolean;
  variant?: "primary" | "accent" | "success";
}
export const Switch = ({
  label,
  desc,
  labelClassName,
  className,
  value,
  onChange,
  disabled,
  inputClassName,
  onDesc,
  offDesc,
  variant = "primary",
  "aria-label": ariaLabel,
}: SwitchProps) => {
  const stateId = useId();
  useFieldTool(onChange, { disabled });
  return (
    <FieldShell
      aria-label={ariaLabel}
      attrs={agentAttrs(onChange)}
      className={className}
      labelClassName={labelClassName}
      label={label}
      desc={desc}
    >
      <div className="flex items-center gap-2">
        <UiSwitch
          variant={variant}
          disabled={disabled}
          className={inputClassName}
          checked={value ?? false}
          aria-describedby={(onDesc ?? offDesc) ? stateId : undefined}
          onChange={(checked) => {
            onChange(checked);
          }}
        />
        {(onDesc ?? offDesc) ? (
          <div id={stateId} className="text-sm text-info">
            {value ? onDesc : offDesc}
          </div>
        ) : null}
      </div>
    </FieldShell>
  );
};

export interface ToggleSelectProps<I, Nullable extends boolean> extends FieldNameProps {
  className?: string;
  labelClassName?: string;
  label?: string;
  desc?: string;
  model?: string;
  field?: string;
  items: readonly (I | { label: string; value: I; disabled?: boolean })[] | EnumInstance<string, I>;
  value: I | null;
  nullable?: Nullable;
  disabled?: boolean;
  validate?: (value: I) => boolean | string;
  onChange: (value: Nullable extends true ? I | null : I) => void;
  btnClassName?: string;
}
export const ToggleSelect = <I extends string | number | boolean | null, Nullable extends boolean = false>({
  className,
  labelClassName,
  label,
  desc,
  items,
  value,
  validate,
  onChange,
  nullable,
  disabled,
  btnClassName,
  "aria-label": ariaLabel,
}: ToggleSelectProps<I, Nullable>) => {
  useFieldTool(onChange, { disabled });
  const { l } = usePage();
  const isEnumValue = isEnum(items as EnumInstance<string, I>);
  const change = onChange as (value: I | null) => void;
  return (
    <FieldShell
      aria-label={ariaLabel}
      attrs={agentAttrs(onChange)}
      className={className}
      labelClassName={labelClassName}
      label={label}
      desc={desc}
      nullable={nullable}
    >
      <UtilToggleSelect<I | null>
        className="mt-2"
        nullable={!!nullable}
        btnClassName={btnClassName}
        items={
          isEnumValue
            ? ((items as EnumInstance<string, I>).values.map((item) => ({
                label: l._(`${(items as unknown as EnumInstance).refName}.${item}`),
                value: item,
              })) as { label: string; value: I; disabled?: boolean }[])
            : (items as { label: string; value: I; disabled?: boolean }[])
        }
        value={value}
        onChange={(selected) => {
          change(selected);
        }}
        onClear={() => {
          change(null);
        }}
        disabled={disabled}
        validate={(selected) => {
          return selected === null ? true : (validate?.(selected) ?? true);
        }}
      />
    </FieldShell>
  );
};

export interface MultiToggleSelectProps<I extends string | number | boolean> extends FieldNameProps {
  className?: string;
  labelClassName?: string;
  label?: string;
  desc?: string;
  items: EnumInstance<string, I> | { label: string; value: I; disabled?: boolean }[] | readonly I[] | I[];
  value: I[] | null;
  disabled?: boolean;
  minlength?: number;
  maxlength?: number;
  validate?: (value: I[]) => boolean | string;
  onChange: (value: I[]) => void;
}
export const MultiToggleSelect = <I extends string | number | boolean>({
  className,
  labelClassName,
  label,
  desc,
  items,
  value,
  minlength,
  maxlength,
  validate,
  onChange,
  disabled,
  "aria-label": ariaLabel,
}: MultiToggleSelectProps<I>) => {
  useFieldTool(onChange, { disabled });
  const { l } = usePage();
  const isEnumValue = isEnum(items as EnumInstance<string, I>);
  return (
    <FieldShell
      aria-label={ariaLabel}
      attrs={agentAttrs(onChange)}
      className={className}
      labelClassName={labelClassName}
      label={label}
      desc={desc}
      nullable={!minlength}
    >
      <UtilToggleSelect.Multi
        nullable={!minlength}
        items={
          isEnumValue
            ? ((items as EnumInstance<string, I>).values.map((item) => ({
                label: l._(`${(items as unknown as EnumInstance).refName}.${item}`),
                value: item,
              })) as { label: string; value: string; disabled?: boolean }[])
            : (items as { label: string; value: string; disabled?: boolean }[])
        }
        value={(value ?? []) as string[]}
        onChange={(values) => {
          onChange(values as I[]);
        }}
        disabled={disabled}
        validate={(value) => {
          if (minlength && value.length < minlength) return l("base.selectTooShortError", { minlength });
          else if (maxlength && value.length > maxlength) return l("base.selectTooLongError", { maxlength });
          else return validate?.(value as I[]) ?? true;
        }}
      />
    </FieldShell>
  );
};
