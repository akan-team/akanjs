import type { ImportDeclaration } from "../estree";
import { defineRule, sourceOf } from "../ruleKit";

const reactHooks = new Set([
  "useState",
  "useEffect",
  "useContext",
  "useReducer",
  "useCallback",
  "useMemo",
  "useRef",
  "useImperativeHandle",
  "useLayoutEffect",
  "useDebugValue",
]);

const namesOf = (node: ImportDeclaration) =>
  node.specifiers.flatMap((specifier) =>
    specifier.type === "ImportSpecifier" && specifier.imported.type === "Identifier"
      ? [specifier.imported, specifier.local]
      : [specifier.local],
  );

export const noImportClientFunctions = defineRule(
  "error",
  {
    hook: "Client React hooks should not be imported in server files.",
    store: "Client store (st) should not be imported in server files.",
  },
  (context) => ({
    ImportDeclaration: (node) => {
      const names = namesOf(node);
      if (sourceOf(node) === "react") {
        const hook = names.find((name) => reactHooks.has(name.name));
        if (hook) context.report({ node: hook, messageId: "hook" });
        return;
      }
      const store = names.find((name) => name.name === "st");
      if (store) context.report({ node: store, messageId: "store" });
    },
  }),
);
