"use client";
import { sharedContext } from "../client/sharedContext";

/** Whether the person has scrolled up in a list that loads its earlier rows above, and reads there. */
export const readsBackContext = /* @__PURE__ */ sharedContext("readsBack", false);
