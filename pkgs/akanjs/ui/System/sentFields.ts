import { AppDate } from "../../base/zonedDate";

export type Field = Element & { value?: string; type?: string; form?: HTMLFormElement | null };

export const textOf = (field: Field): string => field.value ?? field.textContent;

//? A price and a phone number are sent without the marks they are shown with, a mail address in small letters.
const plain = (text: string) =>
  /\p{L}/u.test(text) ? text.trim().toLowerCase() : text.replace(/\D/g, "") || text.trim();

//? A date is sent as its moment, and its field holds the wall clock.
const wallClockOf = (at: Date, timeZone?: string | null) => {
  if (Number.isNaN(at.getTime())) return "";
  try {
    //? Swedish writes `2026-12-24 19:30:00`.
    if (timeZone) return at.toLocaleString("sv", { timeZone }).replace(" ", "T");
  } catch {
    //? A zone the server knew and this browser does not: the field shows the visitor's clock.
  }
  if (process.env.AKAN_PUBLIC_TIME_ZONE) at = new AppDate(at);
  return new Date(at.getTime() - at.getTimezoneOffset() * 60_000).toISOString();
};

const leavesOf = (sent: unknown, timeZone?: string | null): string[] => {
  if (sent === null || sent === undefined || ArrayBuffer.isView(sent)) return [];
  if (sent instanceof Date) return [wallClockOf(sent, timeZone)];
  return typeof sent === "object" ? Object.values(sent).flatMap((value) => leavesOf(value, timeZone)) : [String(sent)];
};

const isTick = ({ type }: Field) => type === "checkbox" || type === "radio";
const isClock = ({ type }: Field) => !!type && /^(date|month|time)/.test(type);

const sentOf = (fields: Field[], sent: unknown): Field[] => {
  const textsIn = (timeZone?: string | null) => leavesOf(sent, timeZone).map(plain);
  const texts = new Set(textsIn());
  const isSent = (field: Field) =>
    texts.has(plain(textOf(field))) ||
    (isClock(field) &&
      textsIn(field.getAttribute("data-time-zone")).some((text) => text.includes(textOf(field).toLowerCase())));
  const found = fields.filter(isSent);
  //? A tick has no text to be known by, so it goes with the last text of its form.
  const isEnded = (form: Field["form"]) =>
    found.some((field) => field.form === form) &&
    fields.every((field) => field.form !== form || isTick(field) || found.includes(field));
  return [...found, ...fields.filter((field) => isTick(field) && field.form && isEnded(field.form))];
};

const strokes = new WeakMap<EventTarget, number>();
const countStroke = ({ target }: Event) => {
  if (target) strokes.set(target, (strokes.get(target) ?? 0) + 1);
};
document.addEventListener("input", countStroke, true);

/**
 * Those of `fields` whose text `sent` carries as a value of its own, told once the write was taken: one typed into again
 * meanwhile is left out. A text may be a password, so what is kept until then is the fields alone.
 */
export const carriedBy = (fields: Field[], sent: unknown): (() => Field[]) => {
  const counts = sentOf(fields, sent).map((field) => [field, strokes.get(field)] as const);
  return () => counts.filter(([field, count]) => strokes.get(field) === count).map(([field]) => field);
};
