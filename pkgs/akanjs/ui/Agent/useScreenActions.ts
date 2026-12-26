"use client";
import { useCallback, useSyncExternalStore } from "react";
import { AgenticSurface } from "use-agentic";
import { UiError } from "../uiError";

export interface ScreenAction {
  name: string;
  description?: string;
  /** The tool's `label` (`st.tool(name, { label })`): what to show a person, in their language. */
  label?: string;
  /** A tool named for a write (`AgentConfirm.writeVerbs`), or one that declares `confirm`: ask the person before `run`. */
  needsConfirm: boolean;
  /** Runs the control's own handler, as its click does; refuses as the tool's guard does. */
  run: () => Promise<void>;
}

/**
 * The actions the current screen publishes that need no argument — what a command palette can offer, and what
 * the agent can do with this screen. A person's pick is not recorded as an agent call.
 */
export const useScreenActions = ({ surface = AgenticSurface.shared }: { surface?: AgenticSurface } = {}) => {
  const subscribe = useCallback((listener: () => void) => surface.subscribe(listener), [surface]);
  useSyncExternalStore(
    subscribe,
    () => surface.version,
    () => surface.version,
  );
  return surface
    .snapshot()
    .tools.filter((tool) => {
      //? The runtime's own tools join only once a chat has a session, and are the agent's means, not the screen's actions.
      if (!surface.declares(tool.name)) return false;
      const required = tool.parameters?.required;
      return (!Array.isArray(required) || required.length === 0) && !surface.tool(tool.name)?.card;
    })
    .map((tool): ScreenAction => {
      const label = surface.tool(tool.name)?.label?.();
      return {
        name: tool.name,
        ...(tool.description ? { description: tool.description } : {}),
        ...(label ? { label } : {}),
        needsConfirm: tool.needsConfirm,
        run: async () => {
          const entry = surface.tool(tool.name);
          if (!entry || !("run" in entry) || !entry.run) return;
          const verdict = entry.guard?.({}) ?? true;
          if (verdict !== true) throw new UiError("toolRefused", verdict);
          await entry.run({});
        },
      };
    });
};
