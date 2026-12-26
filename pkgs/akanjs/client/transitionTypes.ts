export const transitionTypes = ["none", "fade", "bottomUp", "stack", "scaleOut"] as const;
export type TransitionType = (typeof transitionTypes)[number];

const closingTransitions: (TransitionType | undefined)[] = ["bottomUp", "scaleOut", "fade"];

/** @internal Whether a page that came in this way is closed, so its navbar's back button is a cross and not an arrow. */
export const isClosingTransition = (transition?: TransitionType) => closingTransitions.includes(transition);
