import { defineRule, isTemplateChunk } from "../ruleKit";

// Tailwind reads source text, so the chunk before `${` still carries the unterminated `-[`.
const unterminatedArbitraryValue = /(?:^|[\s"'`{([:!])[a-z][a-z0-9-]*-\[[^\]]*$/;

export const noInterpolatedArbitraryClass = defineRule(
  "error",
  {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the message quotes the interpolation it reports
    interpolated:
      "Interpolated Tailwind arbitrary value (e.g. `min-h-[${n}px]`) - the scanner reads source text, so this compiles to no CSS and is silently ignored. Use a style prop for the runtime value, or a fixed set of literal classes.",
  },
  (context) => ({
    TemplateElement: (node) => {
      if (isTemplateChunk(node) && unterminatedArbitraryValue.test(node.value.raw))
        context.report({ node, messageId: "interpolated" });
    },
  }),
);
