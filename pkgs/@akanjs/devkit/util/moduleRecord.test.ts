import { describe, expect, test } from "bun:test";
import { ModuleRecord, type ModuleStatement } from "./moduleRecord";

const spelled = ({ kind, isType, default: name, namespace, names, specifier }: ModuleStatement) => {
  const list = names
    ?.map(({ imported, local, isType: isTypeName, isQuoted }) =>
      [isTypeName ? "type " : "", isQuoted ? "quoted " : "", imported, ">", local].join(""),
    )
    .join(",");
  const parts = [name, namespace && `*>${namespace}`, list === undefined ? null : `{${list}}`].filter(Boolean);
  return `${isType ? "type " : ""}${kind} ${parts.join("+") || "-"} from ${specifier}`;
};

const forms: [form: string, source: string, statements: string[], exports?: string[], dynamic?: string[]][] = [
  ["a bare import", `import "./a";`, ["import - from ./a"]],
  ["a default import", `import A from "./a";`, ["import A from ./a"]],
  ["a list", `import { a, b } from "./a";`, ["import {a>a,b>b} from ./a"]],
  ["an aliased name", `import { a as b } from "./a";`, ["import {a>b} from ./a"]],
  ["a default beside a list", `import A, { type T, b } from "./a";`, ["import A+{type T>T,b>b} from ./a"]],
  ["a namespace", `import * as a from "./a";`, ["import *>a from ./a"]],
  ["a type import", `import type { T } from "./a";`, ["type import {T>T} from ./a"]],
  ["a type default", `import type T from "./a";`, ["type import T from ./a"]],
  ["a list of types alone", `import { type T } from "./a";`, ["import {type T>T} from ./a"]],
  ["an empty list", `import {} from "./a";`, ["import {} from ./a"]],
  ["a quoted name", `import { "a-b" as c } from "./a";`, ["import {quoted a-b>c} from ./a"]],
  ["a name exported under a quoted one", `export { a as "b" } from "./a";`, ["export {quoted a>b} from ./a"], ["b"]],
  [
    "a list over several lines",
    `import {\n  a, // the {old} one\n  /* b */ c,\n} from "./a";`,
    ["import {a>a,c>c} from ./a"],
  ],
  [
    "single quotes and no semicolon",
    `import { a } from './a'\nimport './b'`,
    ["import {a>a} from ./a", "import - from ./b"],
  ],
  [
    "a macro",
    `import { a } from "./a" with { type: "macro" };\nexport const b = a();`,
    ["import {a>a} from ./a"],
    ["b"],
  ],
  ["a star", `export * from "./a";`, ["export - from ./a"]],
  [
    "comments between the words",
    `import /* a */ "./a";\nexport /* b */ * /* b */ from /* b */ "./b";`,
    ["import - from ./a", "export - from ./b"],
  ],
  [
    "several statements on one line",
    `import { a } from "./a"; import "./b"; export * from "./c"; export const d = a;`,
    ["import {a>a} from ./a", "import - from ./b", "export - from ./c"],
    ["d"],
  ],
  ["a star of types", `export type * from "./a";`, ["type export - from ./a"]],
  ["a named star", `export * as a from "./a";`, ["export *>a from ./a"], ["a"]],
  ["a re-exported list", `export { a, b as c } from "./a";`, ["export {a>a,b>c} from ./a"], ["a", "c"]],
  ["a re-exported default", `export { default as a } from "./a";`, ["export {default>a} from ./a"], ["a"]],
  ["re-exported types", `export type { T } from "./a";`, ["type export {T>T} from ./a"]],
  ["a re-exported type in a list", `export { type T, a } from "./a";`, ["export {type T>T,a>a} from ./a"], ["a"]],
  [
    "minified",
    `import{a as b}from"./a";export{c}from"./c";export*from"./d";`,
    ["import {a>b} from ./a", "export {c>c} from ./c", "export - from ./d"],
    ["c"],
  ],
  [
    "a list without `from`",
    `import { a } from "./a";\nconst b = 1;\nexport { a, b as c };`,
    ["import {a>a} from ./a"],
    ["a", "c"],
  ],
  [
    "declarations",
    `export const a = 1, { b, c: [d] } = x;\nexport function e() {}\nexport class F {}\nexport enum G {}\nexport interface H {}\nexport type I = 1;\nexport default 1;`,
    [],
    ["F", "G", "a", "b", "d", "default", "e"],
  ],
  [
    "an import()",
    `const a = () => import("./a");\nexport const b = import(/* c */ './b', {});`,
    [],
    ["b"],
    ["./a", "./b"],
  ],
  ["an import() of a template", `import(\`./a\`);\nimport(\`./\${b}\`);`, [], [], ["./a"]],
  [
    "comments and strings",
    `// import "./a";\n/* export * from "./b"; */\nconst c = 'import("./c")';\nconst d = \`\nimport "./d";\n\`;`,
    [],
  ],
  ["a type query", `export type A = import("./a").A;\nexport const b = {} as typeof import("./b");`, [], ["b"]],
];

describe("ModuleRecord", () => {
  test.each(forms)("%s", (_, source, statements, exports = [], dynamic = []) => {
    const record = ModuleRecord.of("/demo/file.ts", source);
    expect(record.reexports.map(spelled)).toEqual(statements.filter((each) => /^(?:type )?export/.test(each)));
    expect(record.statements.map(spelled)).toEqual(statements);
    expect([...record.exports].sort()).toEqual(exports);
    expect(record.dynamicImports.map(({ specifier }) => specifier)).toEqual(dynamic);
    const values = statements
      .filter((each) => !/^type |^\w+ \{type [^,]*\} /.test(each))
      .map((each) => each.split(" from ")[1]);
    expect(record.followed.map((each) => each.path)).toEqual([...values, ...dynamic]);
    expect(record.stars).toEqual(statements.flatMap((each) => /^export - from (.*)$/.exec(each)?.[1] ?? []));
  });

  test("a statement knows where it stands, where its specifier stands and the comments above it", () => {
    const source = `"use client";\n// first\n/* second */\nimport { a } from "./a";\nexport const b = () => import("./b");\n`;
    const { statements, dynamicImports } = ModuleRecord.of("/demo/file.tsx", source);
    expect(statements).toMatchObject([{ line: 4, names: [{ imported: "a", line: 4 }] }]);
    expect(statements.map(({ fullStart, start }) => source.slice(fullStart, start).trim())).toEqual([
      "// first\n/* second */",
    ]);
    expect(statements.map(({ start, end }) => source.slice(start, end))).toEqual(['import { a } from "./a";']);
    expect(statements.map((each) => source.slice(each.specifierStart, each.specifierEnd))).toEqual(['"./a"']);
    expect(dynamicImports).toEqual([{ specifier: "./b", start: source.indexOf('"./b"'), line: 5 }]);
  });

  test("a chain of calls deeper than the call stack is read", () => {
    const source = `${"a(),".repeat(60_000)}import("./deep");`;
    expect(ModuleRecord.of("/demo/chunk.js", source).dynamicImports).toMatchObject([{ specifier: "./deep", line: 1 }]);
  });

  test("the same text is read once, and a text in another language again", () => {
    const source = 'import { once } from "./once";\n';
    const { statements } = ModuleRecord.of("/demo/a.ts", source);
    expect(ModuleRecord.of("/other/b.ts", source).statements).toBe(statements);
    expect(ModuleRecord.of("/other/b.tsx", source).statements).not.toBe(statements);
    expect(ModuleRecord.of("/demo/a.ts", `${source}\n`).statements).not.toBe(statements);
  });

  test("a generic arrow function is no tag in a `.ts` file, and a `.js` file may hold tags", () => {
    const source = 'import { a } from "./a";\nexport const b = <T>(value: T) => [a, value];\n';
    const record = ModuleRecord.of("/demo/file.ts", source);
    expect(record.followed.map(({ path }) => path)).toEqual(["./a"]);
    expect([...record.exports]).toEqual(["b"]);
    const tag = 'import { a } from "./a";\nexport const b = <p>{a}</p>;\n';
    expect(ModuleRecord.of("/demo/file.js", tag).followed[0]?.path).toBe("./a");
    const typed = 'import { a } from "./a";\nexport const b: string = a;\n';
    expect(ModuleRecord.of("/demo/file.mts", typed).followed.map(({ path }) => path)).toEqual(["./a"]);
  });

  test("a file that does not parse keeps the imports before its fault, and its exports throw", () => {
    const record = ModuleRecord.of("/demo/broken.ts", 'import { a } from "./a";\nexport const b = {{;\n');
    expect(record.statements.map(spelled)).toEqual(["import {a>a} from ./a"]);
    expect(() => record.exports).toThrow();
    expect(() => record.followed).toThrow();
  });
});
