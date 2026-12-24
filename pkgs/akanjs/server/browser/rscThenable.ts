import type { ReactNode } from "react";

export type RscThenable = Promise<ReactNode> & {
  status?: "pending" | "fulfilled" | "rejected";
  value?: ReactNode;
  reason?: unknown;
};

// React's thenable status lets use() read a fulfilled payload synchronously; its suspend-and-ping path intermittently
// lost the re-commit when store updates raced the transition, leaving the previous page's DOM on screen.
export function trackRscThenable(thenable: RscThenable): RscThenable {
  if (thenable.status !== undefined) return thenable;
  thenable.status = "pending";
  thenable.then(
    (value) => {
      thenable.status = "fulfilled";
      thenable.value = value;
    },
    (reason) => {
      thenable.status = "rejected";
      thenable.reason = reason;
    },
  );
  return thenable;
}
