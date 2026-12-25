"use client";
import type { EditorDropSource } from "./drop.type";
import { LazyEditorPlugin } from "./lazyEditorPlugin";
import type { EditorPlugin } from "./plugin";

const drop = new LazyEditorPlugin(() => import("./plugins/DropPlugin").then(({ DropPlugin }) => DropPlugin));

//? "use client" is load-bearing for the same reason as `focus.ts`.
export const dropEditorPlugin = (source: EditorDropSource): EditorPlugin => {
  void drop.preload();
  return { render: () => drop.render({ source }) };
};
