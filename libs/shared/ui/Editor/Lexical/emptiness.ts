"use client";
import { lazy } from "akanjs/webkit";
import { createElement } from "react";

import type { EditorPlugin } from "./plugin";
import type { EmptinessPluginProps } from "./plugins/EmptinessPlugin";

const EmptinessPlugin = lazy(() => import("./plugins/EmptinessPlugin").then(({ EmptinessPlugin }) => EmptinessPlugin), {
  suspense: true,
});

/**
 * Says whether the field holds any text as each keystroke lands. The host's own copy of the document comes from a
 * debounced `onChange` that also skips the first keystroke into an empty field, so a send button lit from it lags.
 *
 * `"use client"` is load-bearing for the same reason as `focus.ts` — see the note there.
 */
export const emptinessEditorPlugin = ({ onEmptyChange }: EmptinessPluginProps): EditorPlugin => {
  void EmptinessPlugin.preload();
  return { render: () => createElement(EmptinessPlugin, { onEmptyChange }) };
};
