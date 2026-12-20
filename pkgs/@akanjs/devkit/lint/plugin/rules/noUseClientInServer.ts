import { defineRule } from "../ruleKit";

export const noUseClientInServer = defineRule(
  "error",
  { useClient: "`use client` should not be used at the top of a server file." },
  (context) => ({
    Literal: (node) => {
      if (node.value === "use client") context.report({ node, messageId: "useClient" });
    },
  }),
);
