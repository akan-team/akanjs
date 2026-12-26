// ios/CalendarPlugin.swift and android/CalendarPlugin.kt refuse the same titles and times.
import { checkFlag, checkObject, invalidArgs } from "../../../packages/core/src/args.ts";
import { contentLines, contentText } from "../../../packages/core/src/contentLines.ts";
import type { NewEvent } from "./index.ts";

function checkText(value: unknown, key: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw invalidArgs(`${key} must be a string`);
  return value;
}

export function checkEvent(event: unknown): NewEvent {
  const { title, start, end, allDay, location, notes, alertMinutes } = checkObject(event, "event");
  if (typeof title !== "string" || title.trim().length === 0) throw invalidArgs("title must be a non-empty string");
  if (typeof start !== "number" || typeof end !== "number" || !Number.isFinite(new Date(start).getTime()))
    throw invalidArgs("start and end must be epoch milliseconds");
  if (!Number.isFinite(new Date(end).getTime()) || end < start) throw invalidArgs("end must not be before start");
  if (
    alertMinutes !== undefined &&
    alertMinutes !== null &&
    !(Number.isInteger(alertMinutes) && Number(alertMinutes) >= 0)
  )
    throw invalidArgs("alertMinutes must be a whole number of minutes, 0 or more");
  return {
    title: title.trim(),
    start,
    end,
    allDay: checkFlag(allDay, "allDay"),
    location: checkText(location, "location"),
    notes: checkText(notes, "notes"),
    alertMinutes: typeof alertMinutes === "number" ? alertMinutes : undefined,
  };
}

const digits = (value: number, length = 2) => String(value).padStart(length, "0");
/** 20270114T090000Z */
const moment = (ms: number) => new Date(ms).toISOString().replace(/[-:]|\.\d+/g, "");
/** 20270114, where the device is. */
const day = (ms: number, later = 0) => {
  const date = new Date(ms);
  date.setDate(date.getDate() + later);
  return `${digits(date.getFullYear(), 4)}${digits(date.getMonth() + 1)}${digits(date.getDate())}`;
};

/** RFC 5545. The end of an all-day event is the day after its last one. */
export const ics = (event: NewEvent, uid: string, now: number): string =>
  contentLines([
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Akan.js//calendar//EN",
    "BEGIN:VEVENT",
    `UID:${uid}`,
    `DTSTAMP:${moment(now)}`,
    ...(event.allDay
      ? [`DTSTART;VALUE=DATE:${day(event.start)}`, `DTEND;VALUE=DATE:${day(event.end, 1)}`]
      : [`DTSTART:${moment(event.start)}`, `DTEND:${moment(event.end)}`]),
    `SUMMARY:${contentText(event.title)}`,
    ...(event.location ? [`LOCATION:${contentText(event.location)}`] : []),
    ...(event.notes ? [`DESCRIPTION:${contentText(event.notes)}`] : []),
    ...(event.alertMinutes === undefined
      ? []
      : [
          "BEGIN:VALARM",
          "ACTION:DISPLAY",
          `DESCRIPTION:${contentText(event.title)}`,
          `TRIGGER:-PT${event.alertMinutes}M`,
          "END:VALARM",
        ]),
    "END:VEVENT",
    "END:VCALENDAR",
  ]);
