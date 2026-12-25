import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { TestFolders } from "./test/testFolders";

const root = import.meta.dir;
const mayGo = "service/predefinedAdaptor/sql/";
const slashed = (file: string) => file.replaceAll(path.sep, "/");
const sourcesIn = (pattern: string) =>
  [...new Bun.Glob(pattern).scanSync({ cwd: root, onlyFiles: true })]
    .map(slashed)
    .filter((file) => !/(^|\/)(node_modules|local)\/|\.(test|fixture|bench|instance)\.[tj]sx?$|\.d\.ts$/.test(file))
    .sort();
const importsOf = (files: string[]) => files.map((file) => `import ${JSON.stringify(`./${file}`)};`).join("\n");

const assigns = (node: ts.Node): boolean => {
  if (ts.isFunctionLike(node)) return false;
  if (ts.isBinaryExpression(node)) {
    const { kind } = node.operatorToken;
    if (kind >= ts.SyntaxKind.FirstAssignment && kind <= ts.SyntaxKind.LastAssignment) return true;
  }
  return ts.forEachChild(node, assigns) === true;
};
const doesOnImport = (statement: ts.Statement): ts.Node[] => {
  if (ts.isVariableStatement(statement)) return assigns(statement) ? [statement] : [];
  if (ts.isClassDeclaration(statement)) return statement.members.filter(ts.isClassStaticBlockDeclaration);
  if (ts.isImportDeclaration(statement)) return statement.importClause ? [] : [statement];
  const defines =
    ts.isFunctionDeclaration(statement) ||
    ts.isInterfaceDeclaration(statement) ||
    ts.isTypeAliasDeclaration(statement) ||
    ts.isExportDeclaration(statement);
  return defines ? [] : [statement];
};

describe("the `sideEffects` of package.json", () => {
  test("keep every file an app imports for what it does, wherever it is, but those of the SQL folder", async () => {
    const files = sourcesIn("**/*.{ts,tsx,js,jsx,mjs,css}");
    const entry = path.join(root, "sideEffects.entry.ts");
    const { outputs } = await Bun.build({
      entrypoints: [entry],
      files: { [entry]: importsOf(files) },
      target: "bun",
      plugins: [
        {
          name: "one-mark-a-file",
          setup: (build) =>
            void build.onLoad({ filter: /\.(tsx?|m?jsx?|css)$/ }, ({ path: file }) =>
              path.basename(file) === path.basename(entry)
                ? undefined
                : {
                    loader: "js",
                    contents: `console.log(${JSON.stringify(`<${slashed(path.relative(root, file))}>`)});`,
                  },
            ),
        },
      ],
    });
    const bundle = await outputs[0]?.text();
    const lost = files.filter((file) => !bundle?.includes(`<${file}>`));
    expect(lost.filter((file) => !file.startsWith(mayGo))).toEqual([]);
    expect(lost).toContain(`${mayGo}PostgresDatabase.ts`);
  });

  test("hold in an installed package, for every pattern of the list and folders in folders", async () => {
    const { dir, removeNow } = TestFolders.make("akan-side-effects");
    const { sideEffects } = (await Bun.file(path.join(root, "package.json")).json()) as { sideEffects: string[] };
    const kept = sideEffects.flatMap((pattern) =>
      pattern.endsWith("/**")
        ? [pattern.replace("**", "effect.ts"), pattern.replace("**", "deep/er/effect.ts")]
        : [pattern.replace("*", "effect")],
    );
    const dropped = [`./${mayGo}effect.ts`, `./${mayGo}driver/effect.ts`];
    const files: Record<string, string> = {
      "main.ts": 'import "akanjs/index.ts";',
      "node_modules/akanjs/package.json": JSON.stringify({ name: "akanjs", type: "module", sideEffects }),
      "node_modules/akanjs/index.ts": importsOf([...kept, ...dropped].map((file) => file.slice(2))),
      ...Object.fromEntries(
        [...kept, ...dropped].map((file) => [`node_modules/akanjs/${file.slice(2)}`, `console.log("<${file}>");`]),
      ),
    };
    await Promise.all(Object.entries(files).map(([file, text]) => Bun.write(path.join(dir, file), text)));
    const { outputs } = await Bun.build({ entrypoints: [path.join(dir, "main.ts")], target: "bun" });
    const printed = [...((await outputs[0]?.text()) ?? "").matchAll(/"<(.+)>"/g)].map(([, file]) => file);
    expect(printed.toSorted()).toEqual(kept.toSorted());
    removeNow();
  });

  test("leave out only files that define things: one of the SQL folder does nothing on import", () => {
    const doing = sourcesIn(`${mayGo}**/*.{ts,tsx,js,jsx,mjs}`).flatMap((file) => {
      const source = ts.createSourceFile(file, readFileSync(path.join(root, file), "utf8"), ts.ScriptTarget.Latest);
      return source.statements.flatMap(doesOnImport).map(
        (node) =>
          `${file.slice(mayGo.length)}: ${
            node
              .getText(source)
              .replaceAll(/\s+/g, " ")
              .split(/ \S*= /)[0]
          }`,
      );
    });
    //* The first fills a variable of its own file, the second makes the slot where it is missing: nobody else needs either.
    expect(doing).toEqual([
      "QueryCompiler.ts: static { compileWrittenOut",
      "statementProbe.ts: probeStore.__akanStatementProbe",
    ]);
  });
});
