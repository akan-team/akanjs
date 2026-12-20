import { defineRule, isTestFile, sourceOf } from "../ruleKit";

const moduleFile = /(?:apps|libs)[/\\][^/\\]+[/\\]lib[/\\][^/\\]+[/\\][^/\\]+\.tsx?$/;
const moduleUiFile = /[/\\]lib[/\\].+\.tsx$/;
const deepAlias = /^@(?:apps|libs)\/[^/]+\/[^/]+\/.+$/;
const envEntry = /^@apps\/[^/]+\/env\/env\.(?:client|server)$/;

export const noDeepInternalImport = defineRule(
  "error",
  {
    alias: "@apps and @libs imports should only reference the first two path segments after the alias.",
    parents:
      "Module files should not import from two or more parent directories. Import from the layer barrel instead: @apps/<app>/<layer> or @libs/<lib>/<layer>.",
    relative:
      "Module UI (.tsx) files under lib must not use internal relative imports like ../cnst. Import from the package client/server entrypoint instead.",
  },
  (context) => {
    const { filename } = context;
    if (isTestFile(filename)) return {};
    const messageIdOf = (source: string) => {
      if (deepAlias.test(source) && !envEntry.test(source)) return "alias";
      if (moduleFile.test(filename) && source.startsWith("../../")) return "parents";
      if (moduleUiFile.test(filename) && source.startsWith("../")) return "relative";
      return null;
    };
    return {
      ImportDeclaration: (node) => {
        const messageId = messageIdOf(sourceOf(node));
        if (messageId) context.report({ node: node.source, messageId });
      },
    };
  },
);
