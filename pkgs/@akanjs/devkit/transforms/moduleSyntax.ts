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

const whitespace = /\s/;

const triviaEnd = (source: string, from: number): number => {
  let at = from;
  while (at < source.length) {
    if (whitespace.test(source.charAt(at))) at += 1;
    else if (source.startsWith("//", at)) {
      const newline = source.indexOf("\n", at + 2);
      at = newline === -1 ? source.length : newline;
    } else if (source.startsWith("/*", at)) {
      const close = source.indexOf("*/", at + 2);
      if (close === -1) return at;
      at = close + 2;
    } else return at;
  }
  return at;
};

const specifierWord = /\b(?:from|import)/g;

const lastSpecifierStart = (source: string): number => {
  let last = -1;
  specifierWord.lastIndex = 0;
  while (specifierWord.test(source)) {
    const quote = triviaEnd(source, specifierWord.lastIndex);
    if (source[quote] !== '"' && source[quote] !== "'") continue;
    last = quote + 1;
    specifierWord.lastIndex = last;
  }
  return last;
};

//* The text through the last statement that can name a module, or one of `specifiers`. A reader of imports parses this
//* alone: the statements before the cut come out as they do in the whole text, and none after it names one.
export const importsHead = (source: string, specifiers?: readonly string[]): string => {
  const within = specifiers
    ? Math.max(...specifiers.map((specifier) => source.lastIndexOf(specifier)))
    : lastSpecifierStart(source);
  if (within < 0) return "";
  const closing = source.slice(within).search(/["'\n]/);
  if (closing === -1) return source;
  const end = triviaEnd(source, within + closing + 1);
  //? Import attributes belong to the statement and may hold any text.
  if (/^(?:with|assert)\b/.test(source.slice(end, end + 7))) return source;
  return source.slice(0, source[end] === ";" ? end + 1 : end);
};

const directiveStatement = /(?:"([^"\\\n]*)"|'([^'\\\n]*)')[ \t]*(?:;|(?=\r?\n|\/[/*]|$))/y;

export const directivesOf = (source: string): string[] => {
  const directives: string[] = [];
  let at = 0;
  for (;;) {
    directiveStatement.lastIndex = triviaEnd(source, at);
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
