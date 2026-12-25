"use client";
import { lazy } from "akanjs/webkit";
import { createElement } from "react";

import type { EditorDropSource } from "./drop.type";
import type { EditorPlugin } from "./plugin";

const DropPlugin = lazy(() => import("./plugins/DropPlugin").then(({ DropPlugin }) => DropPlugin), { suspense: true });

//? "use client" is load-bearing for the same reason as `focus.ts`.
export const dropEditorPlugin = (source: EditorDropSource): EditorPlugin => {
  void DropPlugin.preload();
  return { render: () => createElement(DropPlugin, { source }) };
};
