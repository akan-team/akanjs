import { rawPaletteClass } from "../colorClass";
import { defineRule, stringTextVisitor } from "../ruleKit";

export const noRawPaletteClass = defineRule(
  "error",
  {
    palette:
      "Raw Tailwind palette class (e.g. bg-blue-500) - vocabulary closure strips these, so they render as no CSS. Use a semantic token (bg-primary, text-foreground/70, ...) or suppress the line with // eslint-disable-next-line akan/no-raw-palette-class -- <reason>.",
  },
  (context) =>
    stringTextVisitor((node, text) => {
      if (rawPaletteClass.test(text)) context.report({ node, messageId: "palette" });
    }),
);
