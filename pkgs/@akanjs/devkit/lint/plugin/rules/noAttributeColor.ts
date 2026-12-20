import { defineRule } from "../ruleKit";
import { inlineColorMessage, inlineColorVisitor } from "./noInlineColor";

export const noAttributeColor = defineRule(
  "warn",
  { inlineColor: inlineColorMessage("no-attribute-color") },
  inlineColorVisitor("attribute"),
);
