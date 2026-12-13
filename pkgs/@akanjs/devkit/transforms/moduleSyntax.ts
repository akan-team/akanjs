export interface NamedItem {
  imported: string;
  local: string;
  isType: boolean;
}

export const loaderFor = (absPath: string): "ts" | "tsx" | "js" | "jsx" => {
  if (absPath.endsWith(".tsx")) return "tsx";
  if (absPath.endsWith(".jsx")) return "jsx";
  if (absPath.endsWith(".ts")) return "ts";
  return "js";
};

export const parseNamedList = (listBody: string): NamedItem[] => {
  const out: NamedItem[] = [];
  for (const raw of listBody.split(",")) {
    let rest = raw.trim();
    if (!rest) continue;
    let isType = false;
    if (rest.startsWith("type ")) {
      isType = true;
      rest = rest.slice(5).trim();
    }
    const asMatch = /^(\w+)\s+as\s+(\w+)$/.exec(rest);
    if (asMatch) {
      out.push({ imported: asMatch[1] ?? "", local: asMatch[2] ?? "", isType });
      continue;
    }
    if (/^\w+$/.test(rest)) out.push({ imported: rest, local: rest, isType });
  }
  return out;
};

const leadingTrivia = /(?:\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/)*/y;
const directiveStatement = /(?:"([^"\\\n]*)"|'([^'\\\n]*)')[ \t]*(?:;|(?=\r?\n|\/[/*]|$))/y;

export const directivesOf = (source: string): string[] => {
  const directives: string[] = [];
  let at = 0;
  for (;;) {
    leadingTrivia.lastIndex = at;
    leadingTrivia.exec(source);
    directiveStatement.lastIndex = leadingTrivia.lastIndex;
    const statement = directiveStatement.exec(source);
    if (!statement) return directives;
    directives.push(statement[1] ?? statement[2] ?? "");
    at = directiveStatement.lastIndex;
  }
};

export const isUseClient = (source: string): boolean => directivesOf(source).includes("use client");

const macroImport = /\b(?:with|assert)\s*\{\s*type\s*:\s*["']macro["']\s*\}/;

export const hasMacroImport = (source: string): boolean => macroImport.test(source);

const nodeModules = /[\\/]node_modules[\\/]/;
const akanjsNodeModule = /[\\/]node_modules[\\/]akanjs[\\/]/;

export const isNodeModule = (absPath: string): boolean => nodeModules.test(absPath) && !akanjsNodeModule.test(absPath);
