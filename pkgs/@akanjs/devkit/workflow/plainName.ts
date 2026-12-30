import { baseFieldNames, capitalize, documentMethodNames } from "akanjs/common";

export const sysNamePattern = /^[a-z0-9][a-zA-Z0-9_-]*$/;
export const identifierPattern = /^_{0,2}[a-zA-Z][a-zA-Z0-9_-]*$/;
const keyNamePattern = /^_{0,2}[a-zA-Z][a-zA-Z0-9_]*$/;
const unsafeKeys = new Set(["__proto__", "constructor", "prototype"]);
const packageNamePattern = /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;

export type PlainNameKind = "app" | "lib" | "module" | "service" | "scalar";

export const isWorkflowSysName = (value: unknown): value is string =>
  typeof value === "string" && sysNamePattern.test(value);
export const isWorkflowModuleName = (value: unknown): value is string =>
  typeof value === "string" && identifierPattern.test(value);

export const plainNameProblem = (kind: PlainNameKind, name: string) => {
  const isSys = kind === "app" || kind === "lib";
  if (isSys ? isWorkflowSysName(name) : isWorkflowModuleName(name)) return null;
  return `${JSON.stringify(name)} is no ${kind} name; use letters, digits, - and _, starting with ${isSys ? "a lowercase letter or digit" : "a letter"}`;
};

export const keyNameProblem = (name: string) => {
  if (keyNamePattern.test(name)) return null;
  const form = name
    .split(/[^a-zA-Z0-9_]+/)
    .filter(Boolean)
    .map((word, idx) => (idx ? capitalize(word) : word))
    .join("");
  const refusal = `takes letters, digits and _, starting with a letter, not ${JSON.stringify(name)}`;
  return keyNamePattern.test(form) ? `${refusal}. Use ${form}` : refusal;
};

export const fieldNameProblem = (name: string) => {
  const problem = keyNameProblem(name);
  if (problem) return problem;
  if (baseFieldNames.includes(name)) return `takes another name: every stored model already has "${name}"`;
  if (documentMethodNames.includes(name))
    return `takes another name: "${name}" is a method every document has, so reads and saves would fail`;
  if (unsafeKeys.has(name)) return `takes another name: a document that holds a "${name}" cannot be saved`;
  return null;
};

export const assertPlainName = (kind: PlainNameKind, name: string) => {
  const problem = plainNameProblem(kind, name);
  if (problem) throw new Error(problem);
};

export const assertPackageName = (name: string) => {
  if (packageNamePattern.test(name)) return;
  throw new Error(
    `${JSON.stringify(name)} is no package name; use name or @scope/name, each of lowercase letters, digits, -, . and _, starting with a letter or digit`,
  );
};
