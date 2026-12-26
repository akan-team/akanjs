import { colorClass } from "../colorClass";
import { defineRule, stringTextVisitor } from "../ruleKit";

// Slots that survived into the semantic vocabulary (`primary`, `info`, `success`, `warning`, `neutral`) are not matched.
export const daisyuiColorSlot = colorClass(
  "base-(?:100|200|300|content)|(?:primary|secondary|accent|neutral|info|success|warning|error)-content|error",
);

export const noDaisyuiColorSlot = defineRule(
  "error",
  {
    slot: "daisyUI colour slot - the closed colour vocabulary has no CSS for it, so this renders unstyled. base-100/200/300 -> background/muted/border, base-content -> foreground, <colour>-content -> <colour>-foreground, error -> destructive.",
  },
  (context) =>
    stringTextVisitor((node, text) => {
      if (daisyuiColorSlot.test(text)) context.report({ node, messageId: "slot" });
    }),
);
