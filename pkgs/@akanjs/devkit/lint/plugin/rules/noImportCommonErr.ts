import { defineRule, sourceOf } from "../ruleKit";

const commonErrSource = /^akanjs\/common(?:\/(?:err|index)(?:\.ts)?)?$/;

export const noImportCommonErr = defineRule(
  "error",
  {
    commonErr:
      "Do not import `Err` from akanjs/common: it takes any string, so a mistyped key compiles. Import the typed `Err` from the app/lib dict on the server (import { Err } from '../dict') or from the package client entrypoint in UI ('@libs/<lib>/client', '@apps/<app>/client'), and register the key in that module's dictionary `.error({})`. `common/` and `env/` have no legal `Err`: keep throwing code out of them. Write 'import type' if only the type is needed.",
  },
  (context) => ({
    // A namespace import is not matched: the rule cannot tell `common.Err` from the helpers such an import is for.
    ImportDeclaration: (node) => {
      if (node.importKind === "type" || !commonErrSource.test(sourceOf(node))) return;
      for (const specifier of node.specifiers) {
        const isErr =
          specifier.type === "ImportSpecifier" &&
          specifier.importKind !== "type" &&
          specifier.imported.type === "Identifier" &&
          specifier.imported.name === "Err";
        if (isErr) context.report({ node: specifier, messageId: "commonErr" });
      }
    },
    ExportNamedDeclaration: (node) => {
      if (node.exportKind === "type" || !node.source || !commonErrSource.test(String(node.source.value))) return;
      for (const specifier of node.specifiers) {
        const isErr =
          specifier.exportKind !== "type" && specifier.local.type === "Identifier" && specifier.local.name === "Err";
        if (isErr) context.report({ node: specifier, messageId: "commonErr" });
      }
    },
  }),
);
