import type { Literal } from "../estree";
import { defineRule, dynamicImportVisitor, isValueImport, valueReexportVisitor } from "../ruleKit";

const serverImports = [
  { messageId: "module", pattern: /\.(?:document|dictionary|service|signal)$/ },
  { messageId: "entrypoint", pattern: /^(?:.*\/)?srvkit(?:\/.*)?$|\/server(?:\/.*)?$/ },
  { messageId: "barrel", pattern: /^(?:.*\/)?(?:db|srv|sig|dict|option|useServer)$/ },
];

export const noImportServerInClient = defineRule(
  "error",
  {
    module:
      "Server module. A client or shared file must not import a *.document, *.dictionary, *.service, or *.signal file — take the model from the package client entrypoint ('@libs/<lib>/client') or from its *.constant instead. Write 'import type' if only the type is needed.",
    entrypoint:
      "Server entrypoint. A client or shared file must not import srvkit/ or a package server entrypoint such as '@apps/<app>/server' or 'akanjs/server' — import the matching client entrypoint instead.",
    barrel:
      "Server barrel. A client or shared file must not import db, srv, sig, dict, option, or useServer — read models from cnst, state from st, and Err from the package client entrypoint.",
  },
  (context) => {
    const check = (source: Literal) => {
      const found = serverImports.find(({ pattern }) => pattern.test(String(source.value)));
      if (found) context.report({ node: source, messageId: found.messageId });
    };
    return {
      ImportDeclaration: (node) => {
        // `import type` is erased before bundling; a mixed value-and-type import emits a real edge and is not exempt.
        if (isValueImport(node)) check(node.source);
      },
      ...valueReexportVisitor(check),
      ...dynamicImportVisitor(check),
    };
  },
);
