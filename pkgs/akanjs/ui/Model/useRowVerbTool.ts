"use client";
import { ID } from "akanjs/base";
import { st } from "akanjs/store";

const rowVerbs = {
  edit: { desc: (model: string) => `Open one ${model} in the edit form.`, options: undefined },
  view: { desc: (model: string) => `Open one ${model} in the detail view.`, options: { taint: "exempt" } },
  // The `remove` prefix of the tool name turns on the approval card, the agent's half of a person's confirmation.
  remove: { desc: (model: string) => `Remove one ${model}.`, options: undefined },
} as const;

export type RowVerb = keyof typeof rowVerbs;

// Every row registers the same name; the id rides in the argument, not the closure, so the copies are interchangeable.
export const useRowVerbTool = (verb: RowVerb, model: string, name: string | null, exec: (modelId: string) => unknown) =>
  st.tool(name, rowVerbs[verb].options).desc(rowVerbs[verb].desc(model)).arg("modelId", ID).exec(exec);
