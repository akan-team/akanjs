import type { Literal } from "../estree";
import { defineRule, isValueImport, valueReexportVisitor } from "../ruleKit";

const clientImports = [
  { messageId: "module", pattern: /\.(?:store|Template|Unit|Util|View|Zone)$/ },
  { messageId: "entrypoint", pattern: /^(?:.*\/)?(?:ui|webkit)(?:\/.*)?$|\/client(?:\/.*)?$/ },
  { messageId: "barrel", pattern: /^(?:.*\/)?(?:st|store|useClient)$/ },
];

export const noImportClientInServer = defineRule(
  "error",
  {
    module:
      "Client module. A server or shared file must not import a *.store or a module component (*.Template, *.Unit, *.Util, *.View, *.Zone) — server code reaches the model through cnst and db, never through client state or JSX.",
    entrypoint:
      "Client entrypoint. A server or shared file must not import ui/, webkit/, or a package client entrypoint such as '@libs/<lib>/client' or 'akanjs/client' — import the server entrypoint or a common/ helper instead.",
    barrel:
      "Client barrel. A server or shared file must not import st, store, or useClient — server code holds no client state, and Err comes from dict on the server.",
  },
  (context) => {
    const check = (source: Literal) => {
      const found = clientImports.find(({ pattern }) => pattern.test(String(source.value)));
      if (found) context.report({ node: source, messageId: found.messageId });
    };
    return {
      ImportDeclaration: (node) => {
        // `import type` is erased before bundling; a mixed value-and-type import emits a real edge and is not exempt.
        if (isValueImport(node)) check(node.source);
      },
      ...valueReexportVisitor(check),
    };
  },
);
