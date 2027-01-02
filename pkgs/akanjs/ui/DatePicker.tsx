"use client";
import { type Dayjs, dayjs } from "akanjs/base";
import { cn, usePage } from "akanjs/client";
import { useEffect, useRef } from "react";
import { AiOutlineSwapRight } from "react-icons/ai";

import {
  type ControlNameProps,
  createOverridableControl,
  FieldNamingProvider,
  FieldPart,
  useFieldNaming,
} from "./controlName";
import { chosenDate, NativeDateInput } from "./NativeDateInput";
import { inputRecipe } from "./recipe";

export interface DatePickerProps extends ControlNameProps {
  className?: string;
  value?: Dayjs | null;
  onChange: (value: Dayjs | null) => void;
  showTime?: boolean;
  min?: Dayjs | null;
  max?: Dayjs | null;
  /** Rejected on selection rather than greyed out — a native field constrains only through `min` / `max`. */
  disabledDate?: (date: Dayjs) => boolean | null | undefined;
  /** The zone it is shown and chosen in, by IANA name. Left out, it is the app's `i18n.timeZone`, or else the visitor's. */
  timeZone?: string | null;
  /** Sent through `onChange` once, when the picker first has it and holds no date. */
  defaultValue?: Dayjs;
}

const DefaultDatePicker = ({
  className = "",
  value,
  onChange,
  showTime,
  min,
  max,
  disabledDate,
  timeZone,
  defaultValue,
  ...naming
}: DatePickerProps) => {
  const isDefaulted = useRef(false);
  useEffect(() => {
    if (!defaultValue || isDefaulted.current) return;
    isDefaulted.current = true;
    if (!chosenDate(value)) onChange(defaultValue);
  });

  return (
    <NativeDateInput
      {...naming}
      className={inputRecipe({}, ["text-center", className])}
      type={showTime ? "datetime-local" : "date"}
      nullable
      bounded
      value={value}
      min={min}
      max={max}
      disabledDate={disabledDate}
      timeZone={timeZone}
      onChange={onChange}
    />
  );
};

export interface RangePickerProps extends ControlNameProps {
  className?: string;
  value: [Dayjs | null, Dayjs | null];
  onChange: (value: [Dayjs | null, Dayjs | null]) => void;
  showTime?: boolean;
  /** Rejected on selection rather than greyed out — a native field constrains only through `min` / `max`. */
  disabledDate?: (date: Dayjs) => boolean | null | undefined;
  /** The zone it is shown and chosen in, by IANA name. Left out, it is the app's `i18n.timeZone`, or else the visitor's. */
  timeZone?: string | null;
}

const DefaultRangePicker = ({
  className = "",
  value,
  onChange,
  showTime,
  disabledDate,
  timeZone,
  "aria-required": required,
  ...naming
}: RangePickerProps) => {
  const { l } = usePage();
  const field = useFieldNaming();
  const type = showTime ? "datetime-local" : "date";
  // The wrapper is the field shell, so the inputs carry none: a second border would double the line.
  const inputClassName = "m-0 h-full w-full border-none bg-transparent p-3 text-center focus:outline-hidden";
  return (
    <div
      {...naming}
      role={naming["aria-label"] || naming["aria-labelledby"] ? "group" : undefined}
      className={inputRecipe({}, ["flex h-full w-fit items-center gap-2 p-0", className])}
    >
      <FieldNamingProvider
        value={{
          label: naming["aria-label"],
          labelledBy: naming["aria-labelledby"],
          required: required === undefined ? field.required : required === true || required === "true",
        }}
      >
        <FieldPart word={l("base.rangeStart")}>
          <NativeDateInput
            className={inputClassName}
            type={type}
            nullable
            value={value[0]}
            max={value[1]}
            disabledDate={disabledDate}
            timeZone={timeZone}
            onChange={(start) => {
              onChange([start, chosenDate(value[1]) ?? (start && dayjs())]);
            }}
          />
        </FieldPart>
        <AiOutlineSwapRight className="text-3xl text-muted-foreground" />
        <FieldPart word={l("base.rangeEnd")}>
          <NativeDateInput
            className={inputClassName}
            type={type}
            nullable
            value={value[1]}
            min={value[0]}
            disabledDate={disabledDate}
            timeZone={timeZone}
            onChange={(end) => {
              onChange([chosenDate(value[0]) ?? (end && dayjs()), end]);
            }}
          />
        </FieldPart>
      </FieldNamingProvider>
    </div>
  );
};

export interface TimePickerProps extends ControlNameProps {
  className?: string;
  value: Dayjs | null;
  onChange: (value: Dayjs) => void;
  disabled?: boolean;
  /** Rejected on selection rather than greyed out — a native field constrains only through `min` / `max`. */
  disabledDate?: (date: Dayjs) => boolean | null | undefined;
  /** The zone it is shown and chosen in, by IANA name. Left out, it is the app's `i18n.timeZone`, or else the visitor's. */
  timeZone?: string | null;
}

const DefaultTimePicker = ({
  className,
  value,
  onChange,
  disabled,
  disabledDate,
  timeZone,
  ...naming
}: TimePickerProps) => {
  return (
    <NativeDateInput
      {...naming}
      className={cn("inline-block w-auto", className)}
      type="time"
      value={value}
      disabled={disabled}
      disabledDate={disabledDate}
      timeZone={timeZone}
      onChange={(time) => {
        if (time) onChange(time);
      }}
    />
  );
};

const DatePickerBase = /* @__PURE__ */ createOverridableControl("DatePicker", DefaultDatePicker);

// Native inputs: the browser's own calendar and nothing bundled, at the cost of a themed popup, a display format
// and per-day disabling — an app needing those overrides the slot.
export const DatePicker = Object.assign(DatePickerBase, {
  RangePicker: createOverridableControl("DatePickerRangePicker", DefaultRangePicker),
  TimePicker: createOverridableControl("DatePickerTimePicker", DefaultTimePicker),
});
