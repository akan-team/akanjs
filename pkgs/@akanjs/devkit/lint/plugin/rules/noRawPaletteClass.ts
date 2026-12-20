import { defineRule, stringTextVisitor } from "../ruleKit";

// Bare `bg-neutral` is a semantic token; the numeric suffix is what marks a raw palette class.
const rawPaletteClass =
  /(?:^|[\s"'`{([:!])(?:bg|text|border(?:-[tblrxy])?(?:-[se])?|ring(?:-offset)?|fill|stroke|shadow|from|to|via|divide|outline|decoration|placeholder|caret|accent)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}(?:[\s"'`})\]:/!,]|$)/;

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
