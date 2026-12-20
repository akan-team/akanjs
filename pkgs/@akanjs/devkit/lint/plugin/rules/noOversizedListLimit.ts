import type { AstNode, CallExpression } from "../estree";
import { defineRule, isDotAccess, type SourceCode } from "../ruleKit";

const overMaxPageSize =
  /^(?:50[1-9]|5[1-9][0-9]|[6-9][0-9]{2}|[1-9][0-9]{0,2}(?:_?[0-9]{3})+|[1-9]e\+?(?:[3-9]|[1-9][0-9]+))$/;
const pageSkip = [/^(?:0|null|undefined)$/, /skip|offset/i, /page[\s\S]*\*/i];
const listFetch = /^[a-z][A-Za-z0-9_$]*List(?:[A-Z][A-Za-z0-9_$]*)?$/;
const initFetch = /^(?:init[A-Z][A-Za-z0-9_$]*|get[A-Z][A-Za-z0-9_$]*Init(?:[A-Z][A-Za-z0-9_$]*)?)$/;
const initAction = /^(?:init|refresh)[A-Z][A-Za-z0-9_$]*$/;
const limitAction = /^setLimitOf[A-Z][A-Za-z0-9_$]*$/;

const isNumber = (node: AstNode | undefined) => node?.type === "Literal" && typeof node.value === "number";

const isOverMax = (node: AstNode | undefined): node is AstNode =>
  node?.type === "Literal" && typeof node.value === "number" && overMaxPageSize.test(node.raw);

const isPageSkip = (text: string) => pageSkip.some((pattern) => pattern.test(text));

const nameOf = (node: AstNode) => (node.type === "Identifier" ? node.name : "");

// A rule cannot know a slice's arity, so the positional limit is found by shape: an argument that reads as a skip
// directly before the literal, and after it nothing but a non-numeric sort and a fetch policy.
const positionalLimitOf = (args: AstNode[], sourceCode: SourceCode) => {
  for (const trailing of [0, 1, 2]) {
    const limit = args.at(-1 - trailing);
    const skip = args.at(-2 - trailing);
    const isSortNumeric = trailing > 0 && isNumber(args.at(-trailing));
    if (skip && isOverMax(limit) && !isSortNumeric && isPageSkip(sourceCode.getText(skip))) return limit;
  }
  return null;
};

const optionLimitOf = (args: AstNode[]) => {
  for (const option of args) {
    if (option.type !== "ObjectExpression") continue;
    for (const member of option.properties) {
      if (member.type !== "Property" || member.computed || member.shorthand || member.method) continue;
      const isLimit = member.key.type === "Literal" ? member.key.value === "limit" : nameOf(member.key) === "limit";
      if (isLimit && isOverMax(member.value)) return member.value;
    }
  }
  return null;
};

const limitOf = ({ callee, arguments: args }: CallExpression, sourceCode: SourceCode) => {
  if (callee.type !== "MemberExpression" || callee.computed) return null;
  const name = nameOf(callee.property);
  if (isDotAccess(callee, "fetch")) {
    const positional = listFetch.test(name) ? positionalLimitOf(args, sourceCode) : null;
    return positional ?? (initFetch.test(name) ? optionLimitOf(args) : null);
  }
  if (!isDotAccess(callee.object, "st", "do")) return null;
  if (initAction.test(name)) return optionLimitOf(args);
  return limitAction.test(name) && isOverMax(args[0]) ? args[0] : null;
};

export const noOversizedListLimit = defineRule(
  "error",
  {
    oversized:
      "The server serves at most 500 rows per list request and drops the rest without an error, so this list silently stops at row 500. Page through it at 500 or fewer per request (skip/limit, or st.do.loadMoreOf<Model><Suffix>() while hasMoreOf<Model><Suffix>), or compute what the screen needs on the server in an insight or a dedicated endpoint.",
  },
  (context) => ({
    CallExpression: (node) => {
      const limit = limitOf(node, context.sourceCode);
      if (limit) context.report({ node: limit, messageId: "oversized" });
    },
  }),
);
