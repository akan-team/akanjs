import type { Component } from "react";

/** What a boundary of the framework says of a late part whose files were lost; a boundary of an app says nothing. */
export interface FrameworkBoundary {
  /** `hold`: it would take the error, so the part keeps its place instead. `pass`: it hands the error on. */
  readonly ofLostPart: "hold" | "pass" | undefined;
}

interface Fiber {
  type: unknown;
  stateNode: (Partial<FrameworkBoundary> & Partial<Component>) | null;
  memoizedState: { dehydrated?: unknown } | null;
  return: Fiber | null;
}

export const fiberOf = (component: Component) => Reflect.get(component, "_reactInternals") as Fiber | undefined;

/**
 * Whether an error thrown by `component` would reach a boundary of the app. React asks nobody before it hands an error
 * up, so this reads the way it goes; where React does not show it, the error is thrown as any other.
 */
export const isTakenByApp = (component: Component): boolean => {
  const own = fiberOf(component);
  if (!own) return true;
  for (let at = own.return; at; at = at.return) {
    if (typeof at.type !== "function") continue;
    if (!("getDerivedStateFromError" in at.type) && !at.stateNode?.componentDidCatch) continue;
    const said = at.stateNode?.ofLostPart;
    if (said !== "pass") return said !== "hold";
  }
  return false;
};
