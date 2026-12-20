"use client";
import { type Dayjs, dayjs } from "akanjs/base";
import { actionTagOf, tagAction, useFieldTool } from "akanjs/store";
import { agentAttrs } from "../agentAttrs";
import { inputRecipe } from "../recipe";
import { FieldShell } from "./FieldShell";

export interface DateProps<Nullable extends boolean> {
  label?: string;
  desc?: string;
  labelClassName?: string;
  nullable?: boolean;
  className?: string;
  min?: Dayjs;
  max?: Dayjs;
  value: Nullable extends true ? Dayjs | null : Dayjs;
  showTime?: boolean;
  onChange: (value: Dayjs) => void;
  dateClassName?: string;
}
export const Date = <Nullable extends boolean>({
  className,
  labelClassName,
  nullable,
  label,
  desc,
  value,
  min,
  max,
  onChange,
  showTime,
  dateClassName,
}: DateProps<Nullable>) => {
  useFieldTool(onChange);
  return (
    <FieldShell
      attrs={agentAttrs(onChange)}
      className={className}
      labelClassName={labelClassName}
      label={label}
      desc={desc}
      nullable={nullable}
    >
      <input
        type={showTime ? "datetime-local" : "date"}
        className={inputRecipe({}, [
          // The native date input reports its own min/max violations through `user-invalid`.
          "user-invalid:border-destructive text-xs outline-none duration-200 focus-within:outline-none focus:outline-none",
          dateClassName,
        ])}
        min={min ? (showTime ? dayjs(min).format("YYYY-MM-DDTHH:mm") : dayjs(min).format("YYYY-MM-DD")) : undefined}
        max={max ? (showTime ? dayjs(max).format("YYYY-MM-DDTHH:mm") : dayjs(max).format("YYYY-MM-DD")) : undefined}
        value={value ? (showTime ? dayjs(value).format("YYYY-MM-DDTHH:mm") : dayjs(value).format("YYYY-MM-DD")) : ""}
        onChange={(e) => {
          onChange(dayjs(e.target.value));
        }}
      />
    </FieldShell>
  );
};

export interface DateRangeProps<Nullable extends boolean> {
  label?: string;
  desc?: string;
  labelClassName?: string;
  nullable?: Nullable;
  className?: string;
  min?: Dayjs;
  max?: Dayjs;
  from: Nullable extends true ? Dayjs | null : Dayjs;
  to: Nullable extends true ? Dayjs | null : Dayjs;
  showTime?: boolean;
  onChangeFrom: (value: Dayjs) => void;
  onChangeTo: (value: Dayjs) => void;
  /** The whole range after either end moves. Fires only once both ends are set — nobody can query a half-open one. */
  onChange?: (from: Dayjs, to: Dayjs) => void;
}
export const DateRange = <Nullable extends boolean>({
  className,
  labelClassName,
  nullable,
  label,
  desc,
  from,
  to,
  min,
  max,
  onChangeFrom,
  onChangeTo,
  onChange,
  showTime,
}: DateRangeProps<Nullable>) => {
  // The wrapper really runs the setter, so carrying its tag keeps the endpoint's agent tool and `data-akan-action`.
  const withPair = (setter: (value: Dayjs) => void, pair: (value: Dayjs) => [Dayjs | null, Dayjs | null]) => {
    if (!onChange) return setter;
    const wrapped = (value: Dayjs) => {
      setter(value);
      const [nextFrom, nextTo] = pair(value);
      if (nextFrom && nextTo) onChange(nextFrom, nextTo);
    };
    const tag = actionTagOf(setter);
    return tag ? tagAction(wrapped, tag) : wrapped;
  };
  const changeFrom = withPair(onChangeFrom, (value) => [value, to]);
  const changeTo = withPair(onChangeTo, (value) => [from, value]);
  return (
    <FieldShell className={className} labelClassName={labelClassName} label={label} desc={desc} nullable={nullable}>
      <div className="relative flex w-full flex-col items-start gap-2 pt-2 text-center md:flex-row md:items-center">
        <div className="relative flex w-full flex-col items-start justify-start">
          <div className="absolute -top-2 left-2 z-10 bg-background px-2 text-xs font-light">From</div>
          <Date
            className="w-full"
            dateClassName="w-full"
            showTime={showTime}
            value={from}
            max={max}
            min={min}
            onChange={changeFrom}
          />
        </div>
        <div className="relative flex w-full flex-col items-start gap-2 text-center md:flex-row md:items-center">
          <div className="absolute -top-2 left-2 z-10 bg-background px-2 text-xs font-light">To</div>
          <Date
            className="w-full"
            dateClassName="w-full"
            showTime={showTime}
            value={to}
            max={max}
            min={min}
            onChange={changeTo}
          />
        </div>
      </div>
    </FieldShell>
  );
};
