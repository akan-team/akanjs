import { defineRule } from "../ruleKit";

export const noBangCommentInClient = defineRule(
  "error",
  {
    bang: "A `//!` or `/*!` marker survives minification (Bun keeps it as a legal comment) and ships to the browser. Use `// FIXME:` or `// TODO:` in client-reachable code; keep the bang form for server, srvkit, and CLI files.",
  },
  (context) => ({
    Program: () => {
      for (const comment of context.sourceCode.getAllComments()) {
        const isBang = (comment.type === "Line" || comment.type === "Block") && comment.value.startsWith("!");
        if (isBang) context.report({ node: comment, messageId: "bang" });
      }
    },
  }),
);
