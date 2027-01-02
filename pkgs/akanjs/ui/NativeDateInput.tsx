"use client";
import { type Dayjs, dayjs } from "akanjs/base";
import { cn, msg, usePage } from "akanjs/client";
import { type ChangeEvent, type FocusEvent, type KeyboardEvent, useEffect, useRef } from "react";
import { isUnsetDate } from "../base/isUnsetDate";
import { askDate } from "../store/askedDates";
import { type ControlNameProps, useControlName, useFieldNaming } from "./controlName";
import { clockOf, readBy } from "./namedClock";
import { useIsHydrated } from "./useIsHydrated";
import { useTypedText } from "./useTypedText";

type NativeDateType = "date" | "datetime-local" | "time";

// What each native input reads and writes. `datetime-local` carries no zone and no seconds, so its value is the
// wall clock the user sees; `time` carries no day at all. dayjs parses both back as local, matching the field.
const valueFormat = { date: "YYYY-MM-DD", "datetime-local": "YYYY-MM-DDTHH:mm", time: "HH:mm" } as const;
//? Chrome takes six digits for a year unless `max` says that four are enough.
const lastValue = { date: "9999-12-31", "datetime-local": "9999-12-31T23:59", time: undefined } as const;

/** The date somebody chose: a required one starts as a stand-in, which no field shows. */
export const chosenDate = (value: Dayjs | null | undefined) => (value && !isUnsetDate(value) ? value : null);

type Clock = ReturnType<typeof clockOf>;
const toInputValue = (value: Dayjs | null | undefined, type: NativeDateType, clock: Clock) => {
  const chosen = chosenDate(value);
  const day = chosen && dayjs(chosen);
  return day?.isValid() ? readBy(clock, day).format(valueFormat[type]) : "";
};

/** `type="time"` reports a clock reading only, so the day comes from whatever the field already holds. */
const fromInputValue = (raw: string, type: NativeDateType, base: Dayjs, clock: Clock) => {
  if (!raw) return null;
  //? A year being typed is reported as 0002, 0020 and 0202 first, and `Date` takes the first of them for 1902.
  if (type !== "time" && !/^[1-9]\d{3}-/.test(raw)) return null;
  const text = type === "time" ? `${readBy(clock, base).format(valueFormat.date)}T${raw}` : raw;
  //? `Date` takes a day alone for UTC's, and a day with a time for its own zone's.
  const picked = dayjs(clock ? new clock(type === "date" ? `${text}T00:00` : text).getTime() : text);
  return picked.isValid() ? picked : null;
};

const isEmptied = (input: HTMLInputElement) => !input.value && !input.validity.badInput;

interface NativeDateInputProps extends ControlNameProps {
  id?: string;
  name?: string;
  autoComplete?: string;
  className?: string;
  type: NativeDateType;
  value?: Dayjs | null;
  min?: Dayjs | null;
  max?: Dayjs | null;
  /** Refuses a date outside `min` / `max`, which the browser keeps to in its calendar and not under the keys. */
  bounded?: boolean;
  /** Reports `null` once emptied; without it the field takes back the date it held. */
  nullable?: boolean;
  disabled?: boolean;
  disabledDate?: (date: Dayjs) => boolean | null | undefined;
  timeZone?: string | null;
  onChange: (value: Dayjs | null) => void;
}
/** The browser's own field. Its text is the browser's while keys are pressed: the parts of a date are typed one by one,
 *  and writing a value back between two of them would undo the first. */
export const NativeDateInput = ({
  id,
  name,
  autoComplete,
  className,
  type,
  value,
  min,
  max,
  bounded,
  nullable,
  disabled,
  disabledDate,
  timeZone,
  onChange,
  ...own
}: NativeDateInputProps) => {
  const naming = useControlName(own);
  const { l } = usePage();
  const isHydrated = useIsHydrated();
  const { required } = useFieldNaming();
  // A field marked optional asks for nothing, whatever the constant says.
  const isAsked = isUnsetDate(value) && required !== false && !disabled;
  useEffect(() => (value && isAsked ? askDate(value) : undefined), [value, isAsked]);
  const clock = clockOf(timeZone);
  const held = toInputValue(value, type, clock);
  const { typed, keep, settle } = useTypedText(held, (text) => text);
  const isKeyed = useRef(false);
  const isRefused = useRef(false);
  const beforeKeys = useRef<Dayjs | null>(null);
  const low = toInputValue(min, type, clock) || undefined;
  const high = toInputValue(max, type, clock) || lastValue[type];

  const refuse = (input: HTMLInputElement) => {
    isRefused.current = false;
    msg.warning("base.selectDateError");
    settle();
    // By hand: rendering the value it already holds leaves the DOM node alone.
    input.value = held;
  };
  const settleText = (input: HTMLInputElement) => {
    if (isRefused.current && !(nullable && isEmptied(input))) refuse(input);
    else {
      if (isRefused.current) onChange(null);
      isRefused.current = false;
      settle();
    }
  };
  const handleChange = ({ target }: ChangeEvent<HTMLInputElement>) => {
    const raw = target.value;
    const picked = fromInputValue(raw, type, chosenDate(value) ?? dayjs(), clock);
    const isOutside = bounded && ((!!low && raw < low) || (!!high && raw > high));
    const isTaken = picked ? !isOutside && !disabledDate?.(readBy(clock, picked)) : nullable && isEmptied(target);
    if (!isTaken && !isKeyed.current) {
      refuse(target);
      return;
    }
    if (isKeyed.current) keep(raw);
    else settle();
    isRefused.current = !isTaken;
    if (isTaken) onChange(picked);
    //? On the way to a refused 28 the day was 2, and that one was taken.
    else if (picked && toInputValue(beforeKeys.current, type, clock) !== held) onChange(beforeKeys.current);
  };
  const handleKeyDown = ({ key, currentTarget }: KeyboardEvent<HTMLInputElement>) => {
    if (!isKeyed.current) beforeKeys.current = value ?? null;
    isKeyed.current = true;
    if (key === "Enter" && isRefused.current) settleText(currentTarget);
  };
  const handleBlur = ({ currentTarget }: FocusEvent<HTMLInputElement>) => {
    //? The window lost the focus, not the field: someone who looks a date up elsewhere comes back to a half-typed one.
    if (document.activeElement === currentTarget) return;
    isKeyed.current = false;
    settleText(currentTarget);
  };
  return (
    <input
      {...naming}
      id={id}
      name={name}
      autoComplete={autoComplete}
      //? iOS draws its own look with a box of its own (`content-box`), wider than its place by the padding.
      className={cn("appearance-none", className)}
      type={type}
      value={typed ?? held}
      data-time-zone={clock ? timeZone : undefined}
      data-date-placeholder={
        type === "time" || (typed ?? held)
          ? undefined
          : l(isAsked || required ? "base.selectDateError" : "base.noSelection")
      }
      //? React writes the value of a field it hydrates, and leaves the other attributes as the server's zone had them.
      min={isHydrated ? low : undefined}
      max={isHydrated ? high : lastValue[type]}
      disabled={disabled}
      onChange={handleChange}
      onKeyDown={handleKeyDown}
      onPointerDown={() => {
        isKeyed.current = false;
      }}
      onBlur={handleBlur}
    />
  );
};
