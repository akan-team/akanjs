import type { AstNode, CallExpression, ObjectExpression, Property } from "../estree";
import { defineRule, isNamed } from "../ruleKit";

const endpointBuilders = new Set(["query", "mutation", "pubsub", "message"]);

const isKeyed = (member: Property, name: string) =>
  !member.computed && (member.key.type === "Literal" ? member.key.value === name : isNamed(member.key, name));

const entryOf = (option: ObjectExpression, name: string) =>
  option.properties.find(
    (member): member is Property =>
      member.type === "Property" && !member.method && !member.shorthand && isKeyed(member, name),
  );

// An option the rule cannot read, a variable or a spread, is left alone.
const isUnguarded = (option: ObjectExpression, name: string) => {
  const mayHold = option.properties.some(
    (member) => member.type === "SpreadElement" || (!member.method && isKeyed(member, name)),
  );
  const value = entryOf(option, name)?.value;
  return !mayHold || (value?.type === "ArrayExpression" && value.elements.length === 0);
};

const isWithinCallOf = (node: AstNode, callee: string) => {
  for (let cursor = node.parent; cursor; cursor = cursor.parent)
    if (cursor.type === "CallExpression" && isNamed(cursor.callee, callee)) return true;
  return false;
};

const optionOf = (call: CallExpression): AstNode | null | undefined => {
  const { callee, arguments: args } = call;
  if (callee.type !== "Identifier") return undefined;
  if (endpointBuilders.has(callee.name) && isWithinCallOf(call, "endpoint"))
    return args.length === 1 ? null : args.length === 2 ? args[1] : undefined;
  if (callee.name === "init" && isWithinCallOf(call, "slice"))
    return args.length === 0 ? null : args.length === 1 ? args[0] : undefined;
  return undefined;
};

export const noUnguardedEndpoint = defineRule(
  "warn",
  {
    endpoint:
      "No `guards`, so every call to this endpoint is refused with 403, and outside local operation the server does not boot. Name the guards it needs, or write `guards: [Public]` when anonymous access is the intent.",
    slice:
      "No `guards` on this slice, so it mounts no root list or insight and none of its generated reads and writes. Pass { guards: { root: Admin, get: …, cru: … } }, naming `Public` where anonymous access is the intent.",
    root: "No `root` guard on this slice. Left out, it mounts no root list or insight; `root: []` refuses every caller with 403, and outside local operation the server does not boot. Write `root: Admin`, or `root: Public` for anonymous access.",
  },
  (context) => {
    const checkSlice = (option: AstNode | undefined) => {
      if (option?.type !== "ObjectExpression") return;
      const guards = entryOf(option, "guards")?.value;
      const isOpen = !option.properties.some(
        (member) => member.type === "SpreadElement" || (!member.method && isKeyed(member, "guards")),
      );
      if (isOpen) context.report({ node: option, messageId: "slice" });
      else if (guards?.type === "ObjectExpression" && isUnguarded(guards, "root"))
        context.report({ node: guards, messageId: "root" });
    };
    return {
      CallExpression: (node) => {
        if (isNamed(node.callee, "slice") && node.arguments.length >= 2) checkSlice(node.arguments[1]);
        const option = optionOf(node);
        const isOpen = option === null || (option?.type === "ObjectExpression" && isUnguarded(option, "guards"));
        if (isOpen) context.report({ node: node.callee, messageId: "endpoint" });
      },
    };
  },
);
