import { definePlugin } from "../../../packages/core/src/index.ts";
import { web } from "./web.ts";

export interface NewEvent {
  title: string;
  /** Epoch milliseconds, as Date.getTime() gives them. */
  start: number;
  /** Not before `start`. */
  end: number;
  /** The whole days `start` and `end` fall on where the device is, the last one included. Default false. */
  allDay?: boolean;
  location?: string;
  notes?: string;
  /** Minutes before the start. Android's form has no place for it: there the user's own default holds. */
  alertMinutes?: number;
}

/** "unknown": the system does not tell what became of it, so do not write "added". */
export type AddOutcome = "saved" | "cancelled" | "unknown";

/**
 * Hands an event to the user's calendar, where the user saves it. The app asks for no permission and reads nothing.
 * - iOS: EKEventEditViewController, which tells "saved" or "cancelled". A second one while it is open rejects CANCELLED.
 * - Android: the calendar app's form (ACTION_INSERT). Desktops: an .ics file opened in the default app. Browsers: the
 *   .ics file as a download. All three resolve "unknown" at once; UNSUPPORTED on an Android without a calendar app.
 */
export interface CalendarApi {
  addEvent(event: NewEvent): Promise<{ result: AddOutcome }>;
}

export const calendar = definePlugin<CalendarApi>("calendar", { methods: ["addEvent"], web });
