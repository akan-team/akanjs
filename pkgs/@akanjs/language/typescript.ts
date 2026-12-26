import type * as TS from "typescript";

export type { TS };

export type Ts = typeof TS;

export const loadTypescript = (): Promise<Ts | null> =>
  import("typescript").then(
    (loaded: { default?: Ts }) => loaded.default ?? (loaded as Ts),
    () => null,
  );

//? The host passes its own `ts`; TypeScript 7 (#1198) keeps its guards, enums and node types and replaces what is below.
export const parseSource = (ts: Ts, fileName: string, text: string, scriptKind: TS.ScriptKind) =>
  ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, scriptKind);

export const forEachChild = <T>(ts: Ts, node: TS.Node, visit: (child: TS.Node) => T | undefined) =>
  ts.forEachChild(node, visit);

export const getModifiers = (ts: Ts, node: TS.HasModifiers) => ts.getModifiers(node);
