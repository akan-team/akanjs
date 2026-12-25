import dayjs from "dayjs";

import { isDayjs } from "./isDayjs";

const entriesOf = (value: unknown) => (value instanceof Map || value instanceof Set ? [...value] : value);

/** @internal */
export const isQueryEqual = (value1: unknown, value2: unknown): boolean => {
  if (value1 === value2) return true;
  const [v1, v2] = [entriesOf(value1), entriesOf(value2)];
  if (Array.isArray(v1) && Array.isArray(v2)) {
    if (v1.length !== v2.length) return false;
    for (let i = 0; i < v1.length; i++) if (!isQueryEqual(v1[i], v2[i])) return false;
    return true;
  }
  if ([v1, v2].some((val) => val instanceof Date || isDayjs(val))) return dayjs(v1 as Date).isSame(dayjs(v2 as Date));
  if (typeof v1 !== "object" || typeof v2 !== "object" || v1 === null || v2 === null) return false;
  //? A key holding `undefined` is no key once the query is sent, so the two may differ in such keys alone.
  return Object.keys({ ...v1, ...v2 }).every((key) =>
    isQueryEqual((v1 as Record<string, unknown>)[key], (v2 as Record<string, unknown>)[key]),
  );
};
