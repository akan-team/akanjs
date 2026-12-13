import type ts from "typescript";

export type TypeScript = typeof ts;

let typescriptLoad: Promise<TypeScript> | undefined;

export const loadTypescript = (): Promise<TypeScript> => {
  typescriptLoad ??= import("typescript").then((mod) => (mod.default ?? mod) as TypeScript);
  return typescriptLoad;
};
