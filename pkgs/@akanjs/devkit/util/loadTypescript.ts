export type TypeScript = typeof import("./typescript");

let typescriptLoad: Promise<TypeScript> | undefined;

export const loadTypescript = (): Promise<TypeScript> => {
  typescriptLoad ??= import("./typescript");
  return typescriptLoad;
};
