import { defineRule, isDotAccess } from "../ruleKit";

// The generated name always carries two capital-led segments, which keeps a hand-written `initPayment` endpoint out.
const hydrationCall = /^(?:init[A-Z][A-Za-z0-9_$]*[A-Z][A-Za-z0-9_$]*|get[A-Z][A-Za-z0-9_$]*Init[A-Z][A-Za-z0-9_$]*)$/;

export const noInitFetchInClient = defineRule(
  "error",
  {
    hydration:
      "This is a server-side hydration call. It composes the slice's list and insight queries into a snapshot whose only consumer is the init prop of Load.Units / Load.View, so on the client it costs two extra round-trips for a shell the browser already painted, and the result lands in a value nothing reads. Load it in the route — await fetch.initXInY(...) in page/** and pass the result down as an init prop, or hand the unawaited promise to a Zone and let Load.* resolve it behind a skeleton. To reload from the client, call the generated store action st.do.initXInY() instead, which writes the same data into state.",
  },
  (context) => {
    // A store is client-only by role and carries no directive.
    let isClientFile = /\.store\.ts$/.test(context.filename);
    return {
      Program: (node) => {
        isClientFile ||= node.body.some(
          (statement) => statement.type === "ExpressionStatement" && !!statement.directive?.includes("use client"),
        );
      },
      CallExpression: (node) => {
        const { callee } = node;
        const isHydration =
          isClientFile &&
          callee.type === "MemberExpression" &&
          callee.property.type === "Identifier" &&
          isDotAccess(callee, "fetch") &&
          hydrationCall.test(callee.property.name);
        if (isHydration) context.report({ node, messageId: "hydration" });
      },
    };
  },
);
