import { download } from "../../../packages/core/src/download.ts";
import { defineWebPlugin } from "../../../packages/core/src/index.ts";
import { checkEvent, ics } from "./common.ts";
import type { CalendarApi } from "./index.ts";

export const web = defineWebPlugin<CalendarApi>({
  methods: {
    async addEvent(event) {
      const text = ics(checkEvent(event), crypto.randomUUID(), Date.now());
      download(new Blob([text], { type: "text/calendar" }), "event.ics");
      return { result: "unknown" };
    },
  },
});
