import { defineRule, findNode } from "../ruleKit";

// Only a pure forwarding body: normalization, a multi-write and a nested path each have their own home.
const forwardingBody = /^\{?\s*(?:void\s+|await\s+)?st\.do\.([A-Za-z0-9_$]+)\(([A-Za-z_$][A-Za-z0-9_$]*)\)\s*;?\s*\}?$/;
const fieldSetter = /^set[A-Za-z0-9_$]*On[A-Za-z0-9_$]*$/;

export const noUnpublishedFormSetter = defineRule(
  "error",
  {
    wrapper:
      "This arrow only forwards its argument, and an anonymous closure names no action — the control publishes no agent tool and emits no data-akan-action for the field. Pass the setter by reference: onChange={st.do.setTypeOnTicket}. A wrapper that does more is not reported: normalization belongs in the control's transform prop, a multi-write belongs in a _postSet<Field> hook on the store, and a nested path through writeOnX is reached by the agent through fill<Model>Form.",
  },
  (context) => ({
    JSXAttribute: (node) => {
      const { sourceCode } = context;
      const arrow = findNode(node, sourceCode, (inner) => inner.type === "ArrowFunctionExpression");
      if (arrow?.type !== "ArrowFunctionExpression" || arrow.params.length !== 1) return;
      const [parameter] = arrow.params;
      // A typed parameter stays unreported: the rule never reached it, and reporting it now fails code that passes today.
      if (parameter?.type !== "Identifier" || sourceCode.getText(parameter) !== parameter.name) return;
      const [, action, argument] = forwardingBody.exec(sourceCode.getText(arrow.body)) ?? [];
      if (action && fieldSetter.test(action) && argument === parameter.name)
        context.report({ node: arrow, messageId: "wrapper" });
    },
  }),
);
