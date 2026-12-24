interface Preventable {
  defaultPrevented: boolean;
}

/** An app's handler runs before the control's own on the same event, and `preventDefault()` in it keeps the other from running. */
export const afterOwn =
  <Event extends Preventable>(own: ((event: Event) => void) | undefined, builtIn: (event: Event) => void) =>
  (event: Event) => {
    own?.(event);
    if (!event.defaultPrevented) builtIn(event);
  };
