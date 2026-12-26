import { randomUUID } from "node:crypto";
import { forgetOpenedText, type OpenFile, openText } from "../../../packages/desktop/src/openText.ts";
import { defineDesktopPlugin } from "../../../packages/desktop/src/plugin.ts";
import { checkEvent, ics } from "./common.ts";
import type { CalendarApi } from "./index.ts";

const ID = "calendar";

/** `open` is replaceable, so tests open nothing. */
export const createDesktopCalendar = (open?: OpenFile) =>
  defineDesktopPlugin<CalendarApi>({
    id: ID,
    setup: (ctx) => forgetOpenedText(ctx, ID),
    methods: {
      async addEvent(event, ctx) {
        const text = ics(checkEvent(event), randomUUID(), Date.now());
        await openText(ctx, ID, { name: "event.ics", text }, open);
        return { result: "unknown" };
      },
    },
  });

export default createDesktopCalendar();
