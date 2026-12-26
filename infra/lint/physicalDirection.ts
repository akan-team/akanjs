import type { AstNode } from "@akanjs/devkit/lint/plugin/estree";
import { defineRule, isNamed, stringTextVisitor } from "@akanjs/devkit/lint/plugin/ruleKit";

const logicalUtilities: Record<string, string> = {
  ml: "ms",
  mr: "me",
  pl: "ps",
  pr: "pe",
  "scroll-ml": "scroll-ms",
  "scroll-mr": "scroll-me",
  "scroll-pl": "scroll-ps",
  "scroll-pr": "scroll-pe",
  left: "inset-s",
  right: "inset-e",
  "border-l": "border-s",
  "border-r": "border-e",
  "rounded-l": "rounded-s",
  "rounded-r": "rounded-e",
  "rounded-tl": "rounded-ss",
  "rounded-tr": "rounded-se",
  "rounded-bl": "rounded-es",
  "rounded-br": "rounded-ee",
  "text-left": "text-start",
  "text-right": "text-end",
  "float-left": "float-start",
  "float-right": "float-end",
  "clear-left": "clear-start",
  "clear-right": "clear-end",
};

const spaced = "(?:scroll-)?[mp][lr]|left|right";
const drawn = "border-[lr]|rounded-(?:[lr]|[tb][lr])";
const whole = "(?:text|float|clear)-(?:left|right)";
const value = String.raw`\d|\[|\(|(?:px|auto|full)(?![\w-])`;
const physicalClass = new RegExp(
  String.raw`(?<=^|[\s"'\`:!])-?(?:(${spaced})-(?=${value})|(${drawn})(?=-|[\s"'\`!]|$)|(${whole})(?![\w-]))`,
);

//? Neither has a logical form, so what goes with it has to be placed physically too.
const physicalOnly = /(?:^|[\s"'`:!-])(?:translate-x-|bg-\[position:)/;

const isNamedSide = ({ parent }: AstNode) =>
  parent?.type === "Property" && (isNamed(parent.key, "left") || isNamed(parent.key, "right"));

export const noPhysicalDirection = defineRule(
  "error",
  {
    physical:
      "`{{found}}` is a physical direction, which stays put in a right-to-left language: write `{{logical}}`, the same in a left-to-right one. Where a drag, a measured position or the notch sets the side, disable this line with that reason.",
  },
  (context) =>
    stringTextVisitor((node, text) => {
      const match = physicalClass.exec(text);
      const found = match?.[1] ?? match?.[2] ?? match?.[3];
      if (!found || physicalOnly.test(text) || isNamedSide(node)) return;
      context.report({ node, messageId: "physical", data: { found, logical: logicalUtilities[found] ?? "" } });
    }),
);
