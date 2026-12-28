import { type Dayjs, FIELD_META } from "akanjs/base";
import { isDayjs } from "akanjs/common";
import { type ConstantCls, isDateSlotField } from "akanjs/constant";
import { isUnsetDate } from "../base/isUnsetDate";

const isChosen = (date: Dayjs | null, nullable: boolean) => (date ? date.isValid() && !isUnsetDate(date) : nullable);

//? A record that a client component got from the server is a plain object, its dates own fields in the text of its stamps.
const isRecordsOwn = (seed: object, value: unknown) =>
  "createdAt" in seed &&
  "updatedAt" in seed &&
  !(typeof seed.createdAt === "string" && (value instanceof Date || isDayjs(value)));

/** The dates a seed names, as `crystal`, the model made of it, holds them: out of reach of a form spread from it. */
export const seedDatesOf = (modelRef: ConstantCls, seed: object | undefined, crystal: object) => {
  if (!seed) return {};
  const held = crystal as { [key: string]: Dayjs | null };
  return Object.fromEntries(
    Object.entries(seed)
      .filter(([key, value]) => {
        const field = modelRef[FIELD_META][key];
        if (value === undefined || !field || !isDateSlotField(field) || isRecordsOwn(seed, value)) return false;
        return isChosen(held[key], field.nullable);
      })
      .map(([key]) => [key, held[key]]),
  );
};
