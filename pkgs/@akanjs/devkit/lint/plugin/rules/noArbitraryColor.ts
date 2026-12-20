import { defineRule, stringTextVisitor } from "../ruleKit";

const arbitraryColor = /\[(?:#[0-9a-fA-F]{3,8}|(?:rgb|rgba|hsl|hsla|oklch|oklab|lab|lch|hwb|color)\([^\]]*\))\]/;

export const noArbitraryColor = defineRule(
  "error",
  {
    arbitrary:
      "Arbitrary color value bypasses the semantic token layer (no theme switching, no contrast validation). Use a semantic token, or reference a variable (bg-[--brand]) declared in styles.css.",
  },
  (context) =>
    stringTextVisitor((node, text) => {
      if (arbitraryColor.test(text)) context.report({ node, messageId: "arbitrary" });
    }),
);
