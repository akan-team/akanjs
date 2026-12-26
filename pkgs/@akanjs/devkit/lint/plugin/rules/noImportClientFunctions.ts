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
const store = new Set(["st"]);

export const noImportClientFunctions = defineRule(
  "error",
  {
    hook: "Client React hooks should not be imported in server files.",
    store: "Client store (st) should not be imported in server files.",
  },
  (context) => ({
    ImportDeclaration: (node) => {
      const imported = (names: ReadonlySet<string>) =>
        node.specifiers.find((specifier) => {
          if (specifier.type !== "ImportSpecifier") return false;
          return names.has(specifier.imported.type === "Identifier" ? specifier.imported.name : "");
        })?.local;
      const isReact = sourceOf(node) === "react";
      const taken = imported(isReact ? reactHooks : store);
      if (taken) context.report({ node: taken, messageId: isReact ? "hook" : "store" });
    },
  }),
);
