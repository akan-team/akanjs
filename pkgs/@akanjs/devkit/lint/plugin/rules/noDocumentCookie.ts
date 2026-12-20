import type { AstNode } from "../estree";
import { defineRule, isDotAccess, isNamed } from "../ruleKit";

const isDocument = (node: AstNode) =>
  isNamed(node, "document") || ["window", "globalThis", "self"].some((root) => isDotAccess(node, root, "document"));

export const noDocumentCookie = defineRule(
  "error",
  {
    cookie:
      "`document.cookie` is always empty on a native app page (app://localhost keeps no cookies), so this value vanishes in the app. Use `getCookie` / `setCookie` / `removeCookie` from `akanjs/client`.",
  },
  (context) => ({
    MemberExpression: (node) => {
      const isCookie = !node.computed && isNamed(node.property, "cookie") && isDocument(node.object);
      if (isCookie) context.report({ node, messageId: "cookie" });
    },
  }),
);
