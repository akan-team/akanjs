import type { AstNode } from "@akanjs/devkit/lint/plugin/estree";
import { defineRule, isFunctionNode, isNamed } from "@akanjs/devkit/lint/plugin/ruleKit";
import { unwrapAwait } from "./fixedWait";

const untilModule = /(?:^akanjs\/test|(?:^|\/)test\/until|^\.\/until)$/;
const counts = new Set(["length", "size"]);

const answerOf = (read: AstNode | undefined): AstNode | null => {
  if (!read || !isFunctionNode(read)) return null;
  if (read.body.type !== "BlockStatement") return unwrapAwait(read.body);
  const last = read.body.body.at(-1);
  return last?.type === "ReturnStatement" ? unwrapAwait(last.argument) : null;
};

export const noCountInUntil = defineRule(
  "error",
  {
    count:
      "`until` ends at the first value other than `undefined`, `null` or `false`, and a count of 0 is one, so this waits for nothing. Compare it: `until(() => {{count}} > 0)`.",
  },
  ({ sourceCode, report }) => {
    const names = new Set<string>();
    return {
      ImportDeclaration: ({ source, specifiers }) => {
        if (typeof source.value !== "string" || !untilModule.test(source.value)) return;
        for (const specifier of specifiers)
          if (specifier.type === "ImportSpecifier" && isNamed(specifier.imported, "until"))
            names.add(specifier.local.name);
      },
      CallExpression: ({ callee, arguments: args }) => {
        if (callee.type !== "Identifier" || !names.has(callee.name)) return;
        const answer = answerOf(args[0]);
        if (answer?.type !== "MemberExpression" || answer.property.type !== "Identifier") return;
        if (!counts.has(answer.property.name)) return;
        report({ node: answer, messageId: "count", data: { count: sourceCode.getText(answer) } });
      },
    };
  },
);
