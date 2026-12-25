"use client";
import { type Dayjs, dayjs } from "akanjs/base";
import { usePage } from "akanjs/client";
import { actionTagOf, tagAction, useFieldTool } from "akanjs/store";
import { type InputHTMLAttributes, type ReactNode, useId } from "react";
import { agentAttrs } from "../agentAttrs";
import { FieldPart, useControlName } from "../controlName";
import { inputRecipe } from "../recipe";
import { type FieldNameProps, FieldShell } from "./FieldShell";

const DateInput = (props: InputHTMLAttributes<HTMLInputElement>) => <input {...props} {...useControlName(props)} />;

export interface DateProps<Nullable extends boolean> extends FieldNameProps {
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
  "aria-label": ariaLabel,
}: DateProps<Nullable>) => {
  useFieldTool(onChange);
  return (
    <FieldShell
      aria-label={ariaLabel}
      attrs={agentAttrs(onChange)}
      className={className}
      labelClassName={labelClassName}
      label={label}
      desc={desc}
      nullable={nullable}
      required={!nullable}
    >
      <DateInput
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

interface RangeEndProps {
  className: string;
  word: string;
  children: ReactNode;
}
const RangeEnd = ({ className, word, children }: RangeEndProps) => {
  const wordId = useId();
  return (
    <div className={className}>
      <div id={wordId} className="absolute -top-2 left-2 z-10 bg-background px-2 text-xs font-light">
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
  "aria-label": ariaLabel,
}: DateRangeProps<Nullable>) => {
  const { l } = usePage();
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
        <RangeEnd
          className="relative flex w-full flex-col items-start justify-start"
          word={l.trans({ en: "From", ko: "시작" })}
        >
          <Date
            nullable={nullable}
            className="w-full"
            dateClassName="w-full"
            showTime={showTime}
            value={from}
            max={max}
            min={min}
            onChange={changeFrom}
          />
        </RangeEnd>
        <RangeEnd
          className="relative flex w-full flex-col items-start gap-2 text-center md:flex-row md:items-center"
          word={l.trans({ en: "To", ko: "끝" })}
        >
          <Date
            nullable={nullable}
            className="w-full"
            dateClassName="w-full"
            showTime={showTime}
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
