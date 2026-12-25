"use client";
import { LazyEditorPlugin } from "./lazyEditorPlugin";
import type { EditorPlugin } from "./plugin";
import type { EditorInsertTools } from "./plugins/InsertToolsPlugin";

const insertTools = new LazyEditorPlugin(() =>
  import("./plugins/InsertToolsPlugin").then(({ InsertToolsPlugin }) => InsertToolsPlugin),
);

//? "use client" is load-bearing for the same reason as `focus.ts`.
export const insertToolsEditorPlugin = (onTools: (tools: EditorInsertTools | null) => void): EditorPlugin => {
  void insertTools.preload();
  return { render: () => insertTools.render({ onTools }) };
};
