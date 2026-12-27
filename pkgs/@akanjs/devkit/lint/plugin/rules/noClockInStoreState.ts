import type { AstNode, FunctionNode, Program } from "../estree";
import { childrenOf, defineRule, findNode, isDotAccess, isFunctionNode, isNamed, type SourceCode } from "../ruleKit";

const clockMembers = [
  ["Date", "now"],
  ["performance", "now"],
  ["Math", "random"],
  ["crypto", "randomUUID"],
  ["crypto", "getRandomValues"],
] as const;

const isClockRead = (node: AstNode) => {
  if (node.type === "NewExpression") return isNamed(node.callee, "Date") && !node.arguments.length;
  if (node.type !== "CallExpression") return false;
  const { callee } = node;
  if (isNamed(callee, "Date")) return true;
  if (isNamed(callee, "dayjs")) return !node.arguments.length;
  return clockMembers.some(([object, name]) => isDotAccess(callee, object, name));
};

// A moment handed to another function may come back as anything, so only what is worked out from it in place counts.
const isMoment = (node: AstNode, moments: ReadonlySet<string>): boolean => {
  if (isClockRead(node)) return true;
  const holds = (part: AstNode) => isMoment(part, moments);
  switch (node.type) {
    case "Identifier":
      return moments.has(node.name);
    case "MemberExpression":
      return holds(node.object);
    case "BinaryExpression":
      return holds(node.left) || holds(node.right);
    case "TemplateLiteral":
      return node.expressions.some(holds);
    case "CallExpression":
    case "NewExpression": {
      const isDate = isNamed(node.callee, "dayjs") || isNamed(node.callee, "Date");
      return holds(node.callee) || (isDate && node.arguments.some(holds));
    }
    default:
      return false;
  }
};

const momentsOf = (program: Program) => {
  const moments = new Set<string>();
  for (const statement of program.body) {
    const declared = statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
    if (declared?.type !== "VariableDeclaration" || declared.kind !== "const") continue;
    for (const { id, init } of declared.declarations)
      if (id.type === "Identifier" && init && isMoment(init, moments)) moments.add(id.name);
  }
  return moments;
};

const isRenamedIn = (state: FunctionNode, name: string, sourceCode: SourceCode) => {
  const binds = (pattern: AstNode) => findNode(pattern, sourceCode, (node) => isNamed(node, name)) !== null;
  const declares = (node: AstNode) => node.type === "VariableDeclarator" && binds(node.id);
  return state.params.some(binds) || findNode(state.body, sourceCode, declares) !== null;
};

const isType = ({ type }: AstNode) =>
  type.startsWith("TS") && !/^TS(?:As|Satisfies|NonNull|TypeAssertion|Instantiation)/.test(type);

const evaluatedIn = (node: AstNode, sourceCode: SourceCode) => {
  if (node.type === "MemberExpression" && !node.computed) return [node.object];
  if (node.type === "Property" && !node.computed) return [node.value];
  return childrenOf(node, sourceCode).filter((child) => !isType(child));
};

const readsIn = (node: AstNode, moments: ReadonlySet<string>, sourceCode: SourceCode): AstNode[] => {
  if (isFunctionNode(node)) return [];
  if (isClockRead(node) || (node.type === "Identifier" && moments.has(node.name))) return [node];
  return evaluatedIn(node, sourceCode).flatMap((child) => readsIn(child, moments, sourceCode));
};

export const noClockInStoreState = defineRule(
  "warn",
  {
    clock:
      "A server process makes a store's first state once, so `{{read}}` stands still here: every visitor gets the same moment or random value until the server starts again, and the browser hydrates from another one. Write null as the first value (from: null as Dayjs | null) and read the clock in an action, an effect or the component that shows it.",
  },
  (context) => {
    const { sourceCode } = context;
    let moments: ReadonlySet<string> = new Set();
    return {
      Program: (program) => {
        moments = momentsOf(program);
      },
      CallExpression: ({ callee, arguments: args }) => {
        if (!isNamed(callee, "store")) return;
        for (const state of args.filter(isFunctionNode)) {
          const seen = new Set([...moments].filter((name) => !isRenamedIn(state, name, sourceCode)));
          for (const node of readsIn(state.body, seen, sourceCode))
            context.report({ node, messageId: "clock", data: { read: sourceCode.getText(node) } });
        }
      },
    };
  },
);
