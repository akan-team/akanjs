import type { ReactNode } from "react";

export const invalidMessageOf = (
  skip: unknown,
  result: boolean | string | undefined,
  l: (key: "base.invalidValueError") => string,
) => (skip || result === true ? null : result === false ? l("base.invalidValueError") : result);

interface InvalidMessageProps {
  id: string;
  message: ReactNode;
}
// Mounted while empty: a reader announces a change in a live region it already knows, not one that arrives with its text.
export const InvalidMessage = ({ id, message }: InvalidMessageProps) => (
  <div id={id} aria-live="polite" className="absolute -bottom-4">
    {message ? <div className="animate-fadeIn text-xs text-destructive">{message}</div> : null}
  </div>
);
