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

export const noImportClientFunctions = defineRule(
  "error",
  {
    hook: "Client React hooks should not be imported in server files.",
    store: "Client store (st) should not be imported in server files.",
  },
  (context) => ({
    ImportDeclaration: (node) => {
      const names = node.specifiers.map((specifier) => specifier.local);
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
