"use client";
import { lazy } from "akanjs/webkit";
import { createElement } from "react";

import type { EditorPlugin } from "./plugin";
import type { EditorInsertTools } from "./plugins/InsertToolsPlugin";

const InsertToolsPlugin = lazy(
  () => import("./plugins/InsertToolsPlugin").then(({ InsertToolsPlugin }) => InsertToolsPlugin),
  { suspense: true },
);

//? "use client" is load-bearing for the same reason as `focus.ts`.
export const insertToolsEditorPlugin = (onTools: (tools: EditorInsertTools | null) => void): EditorPlugin => {
  void InsertToolsPlugin.preload();
  return { render: () => createElement(InsertToolsPlugin, { onTools }) };
};
