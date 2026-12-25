import type { RouteOptions } from "./router";

interface ServerStep {
  /** Changes the server, once the navigation guards let the visitor go and before the page there is asked for. */
  change: () => void;
  /** Tells of the change, once the page on screen is known to be on its way out. */
  tell: () => void;
}

const steps = new WeakMap<RouteOptions, ServerStep>();

/** The options of a `router.replace` that changes the server the app calls as it begins. */
export const serverMoveOptions = (step: ServerStep): RouteOptions => {
  const options: RouteOptions = {};
  steps.set(options, step);
  return options;
};

export const serverStepOf = (options: RouteOptions | undefined) => (options ? steps.get(options) : undefined);
