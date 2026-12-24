import path from "node:path";
import { createAst, createFactReader } from "@akanjs/language";
import ts from "typescript";
import type { RuntimeSourceFile } from "./runtimeModuleFacts";

type SignalCallee = "slice" | "endpoint";

export interface UnreadSignalName {
  file: string;
  line: number;
  message: string;
  fix: string;
}

//* Where a signal file keeps its slices or endpoints out of the call that declares them. A build reads the names from
//* the source, so one it cannot read is known to no page, and a page that uses it loads the whole runtime.
export class UnreadSignalNames {
  static readonly #ast = createAst(ts);
  static readonly #reader = createFactReader(ts, UnreadSignalNames.#ast);
  static readonly #callees = new Set<string>(["slice", "endpoint"]);
  static readonly #example = {
    slice: (model: string) => `slice(srv.${model}, { guards: … }, (init) => ({ inOrg: init()… }))`,
    endpoint: (model: string) => `endpoint(srv.${model}, ({ query }) => ({ ${model}Count: query(…)… }))`,
  } as const;

  static of(source: RuntimeSourceFile, model: string): UnreadSignalName[] {
    return source.sourceFile.statements.flatMap((statement) => {
      if (!ts.isClassDeclaration(statement) || !statement.name) return [];
      const heritage = UnreadSignalNames.#ast.heritageCallNamed(statement, UnreadSignalNames.#callees);
      const unread = heritage
        ? UnreadSignalNames.#inCall(source, heritage.call, heritage.callee as SignalCallee, model)
        : UnreadSignalNames.#inHeritage(statement, model);
      if (!unread) return [];
      const name = statement.name.text;
      const { line } = source.sourceFile.getLineAndCharacterOfPosition(unread.at.getStart(source.sourceFile));
      return [
        {
          file: source.file,
          line: line + 1,
          message: `a build cannot read the names \`${name}\` declares, because ${unread.why}, so every page that uses one loads every module's code and texts`,
          fix: unread.fix,
        },
      ];
    });
  }

  static inText({ file, text }: { file: string; text: string }): UnreadSignalName[] {
    const sourceFile = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    return UnreadSignalNames.of({ file, sourceFile }, path.basename(file, ".signal.ts"));
  }

  static #inHeritage(statement: ts.ClassDeclaration, model: string) {
    const [, kind] = statement.name?.text.match(/(Slice|Endpoint)$/) ?? [];
    const base = statement.heritageClauses?.[0]?.types[0]?.expression;
    if (!kind || !base || !ts.isIdentifier(base)) return null;
    const example = UnreadSignalNames.#example[kind.toLowerCase() as SignalCallee](model);
    return { at: base, why: `it extends \`${base.text}\``, fix: `extend the call itself: \`${example}\`` };
  }

  static #inCall({ sourceFile }: RuntimeSourceFile, call: ts.CallExpression, callee: SignalCallee, model: string) {
    const [service, ...rest] = call.arguments;
    const example = UnreadSignalNames.#example[callee](model);
    if (service && !UnreadSignalNames.#reader.moduleRefOf(service, "srv"))
      return {
        at: service,
        why: `its service is \`${service.getText(sourceFile)}\``,
        fix: `write \`srv.${model}\` in the call: \`${example}\``,
      };
    const writeKeys = `write the keys in the call: \`${example}\``;
    for (const arg of rest) {
      const value = UnreadSignalNames.#reader.unwrap(arg);
      if (ts.isSpreadElement(arg) || ts.isObjectLiteralExpression(value)) continue;
      if (!ts.isArrowFunction(value) && !ts.isFunctionExpression(value)) {
        //? A slice's options may be a variable, which leaves the names readable; the function after them may not.
        if (callee === "slice" && arg === rest[0]) continue;
        return { at: arg, why: `they are kept in \`${arg.getText(sourceFile)}\``, fix: writeKeys };
      }
      const keys = UnreadSignalNames.#ast.firstObjectReturnedByArrow(value);
      if (!keys) return { at: value.body, why: "its function returns no object written there", fix: writeKeys };
      const unread = keys.properties.find((property) => !UnreadSignalNames.#ast.propertyName(property));
      if (unread)
        return {
          at: unread,
          why: `\`${unread.getText(sourceFile).split("\n")[0]}\` names no key`,
          fix: "write each key out in this object",
        };
    }
    return null;
  }
}
