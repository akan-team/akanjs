"use client";
import type { Dayjs } from "akanjs/base";
import { usePage } from "akanjs/client";
import { actionTagOf, tagAction, useFieldTool } from "akanjs/store";
import { type ReactNode, useId } from "react";
import { agentAttrs } from "../agentAttrs";
import { FieldPart } from "../controlName";
import { chosenDate, NativeDateInput } from "../NativeDateInput";
import { inputRecipe } from "../recipe";
import { type FieldInputProps, type FieldNameProps, FieldShell } from "./FieldShell";

export interface DateProps<Nullable extends boolean>
  extends FieldNameProps, Pick<FieldInputProps, "autoComplete" | "name"> {
  label?: string;
  desc?: string;
  labelClassName?: string;
  nullable?: boolean;
  className?: string;
  min?: Dayjs;
  max?: Dayjs;
  value: Nullable extends true ? Dayjs | null : Dayjs;
  showTime?: boolean;
  /** The zone it is shown and chosen in, by IANA name. Left out, it is the app's `i18n.timeZone`, or else the visitor's. */
  timeZone?: string | null;
  /** A `nullable` field hands over `null` once it is emptied. */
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
  timeZone,
  dateClassName,
  autoComplete,
  name,
  "aria-label": ariaLabel,
}: DateProps<Nullable>) => {
  useFieldTool(onChange);
  const controlId = useId();
  return (
    <FieldShell
      aria-label={ariaLabel}
      htmlFor={controlId}
      attrs={agentAttrs(onChange)}
      className={className}
      labelClassName={labelClassName}
      label={label}
      desc={desc}
      nullable={nullable}
      required={!nullable}
    >
      <NativeDateInput
        id={controlId}
        name={name}
        autoComplete={autoComplete}
        type={showTime ? "datetime-local" : "date"}
        className={inputRecipe({}, [
          // The native date input reports its own min/max violations through `user-invalid`.
          "user-invalid:border-destructive text-xs duration-200 focus-within:outline-hidden focus:outline-hidden",
          dateClassName,
        ])}
        bounded
        nullable={nullable}
        min={min}
        max={max}
        timeZone={timeZone}
        value={value}
        onChange={(date) => {
          onChange(date as Dayjs);
        }}
      />
    </FieldShell>
  );
};

interface RangeEndProps {
  className: string;
  word: string;
  children: ReactNode;
}
const RangeEnd = ({ className, word, children }: RangeEndProps) => {
  const wordId = useId();
  return (
    <div className={className}>
      <div id={wordId} className="absolute inset-s-2 -top-2 z-10 bg-background px-2 text-xs font-light">
        {word}
      </div>
      <FieldPart word={word} wordId={wordId}>
        {children}
      </FieldPart>
    </div>
  );
};

export interface DateRangeProps<Nullable extends boolean> extends FieldNameProps {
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
  /** The zone it is shown and chosen in, by IANA name. Left out, it is the app's `i18n.timeZone`, or else the visitor's. */
  timeZone?: string | null;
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
  timeZone,
  "aria-label": ariaLabel,
}: DateRangeProps<Nullable>) => {
  const { l } = usePage();
  // The wrapper really runs the setter, so carrying its tag keeps the endpoint's agent tool and `data-akan-action`.
  const withPair = (setter: (value: Dayjs) => void, pair: (value: Dayjs) => [Dayjs | null, Dayjs | null]) => {
    if (!onChange) return setter;
    const wrapped = (value: Dayjs) => {
      setter(value);
      const [nextFrom, nextTo] = pair(value);
      if (chosenDate(nextFrom) && chosenDate(nextTo)) onChange(nextFrom as Dayjs, nextTo as Dayjs);
    };
    const tag = actionTagOf(setter);
    return tag ? tagAction(wrapped, tag) : wrapped;
  };
  const changeFrom = withPair(onChangeFrom, (value) => [value, to]);
  const changeTo = withPair(onChangeTo, (value) => [from, value]);
  return (
    <FieldShell
      group
      aria-label={ariaLabel}
      className={className}
      labelClassName={labelClassName}
      label={label}
      desc={desc}
      nullable={nullable}
    >
      <div className="relative flex w-full flex-col items-start gap-2 pt-2 text-center md:flex-row md:items-center">
        <RangeEnd className="relative flex w-full flex-col items-start justify-start" word={l("base.dateFrom")}>
          <Date
            nullable={nullable}
            className="w-full"
            dateClassName="w-full"
            showTime={showTime}
            timeZone={timeZone}
            value={from}
            max={max}
            min={min}
            onChange={changeFrom}
          />
        </RangeEnd>
        <RangeEnd
          className="relative flex w-full flex-col items-start gap-2 text-center md:flex-row md:items-center"
          word={l("base.dateTo")}
        >
          <Date
            nullable={nullable}
            className="w-full"
            dateClassName="w-full"
            showTime={showTime}
            timeZone={timeZone}
            value={to}
            max={max}
            min={min}
            onChange={changeTo}
          />
        </RangeEnd>
      </div>
    </FieldShell>
  );
};
