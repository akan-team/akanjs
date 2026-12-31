"use client";
import { sharedContext } from "../client/sharedContext";

/** Whether the page slides away under the next one: it is in sight still, and left only once that is over. */
export const pageLeavingContext = /* @__PURE__ */ sharedContext("pageLeaving", false);
