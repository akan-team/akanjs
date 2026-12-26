import { CliError } from "./log.ts";

interface Symbol {
  kind: string;
  type: string;
  name: string;
  value: string;
}

/** The lines of an R.txt: `int string app_name 0x7f0b0001`, `int[] styleable View { 0x7f010002, 0x0 }`. */
const symbolsOf = (text: string): Symbol[] =>
  [...text.matchAll(/^(int(?:\[\])?) (\w+) (\w+) (.+)$/gm)].map(([, kind = "", type = "", name = "", value = ""]) => ({
    kind,
    type,
    name,
    value: value.trim(),
  }));

const PACKAGE = /^[A-Za-z_]\w*(\.[A-Za-z_]\w*)*$/;

/** One R class for each library package, with what the library itself names and the ids that has in this app. */
export function librarySymbols(
  app: string,
  libraries: { coordinate: string; package: string; symbols: string }[],
): Map<string, string> {
  const ids = new Map(symbolsOf(app).map((symbol) => [`${symbol.kind} ${symbol.type} ${symbol.name}`, symbol]));
  const wrong = libraries.find((library) => !PACKAGE.test(library.package));
  if (wrong) throw new CliError(`${wrong.coordinate}: ${JSON.stringify(wrong.package)} is no package name`);
  return new Map(
    [...Map.groupBy(libraries, (library) => library.package)].map(([name, sharing]) => {
      const keys = sharing.flatMap(({ symbols }) => symbolsOf(symbols).map((s) => `${s.kind} ${s.type} ${s.name}`));
      return [
        name,
        rClass(
          name,
          [...new Set(keys)].flatMap((key) => ids.get(key) ?? []),
        ),
      ];
    }),
  );
}

const rClass = (name: string, symbols: Symbol[]) => `package ${name};

public final class R {
${[...Map.groupBy(symbols, ({ type }) => type)]
  .map(
    ([type, own]) => `  public static final class ${type} {
${own.map((s) => `    public static final ${s.kind} ${s.name} = ${s.value};`).join("\n")}
  }`,
  )
  .join("\n")}
}
`;
