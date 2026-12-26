import { describe, expect, test } from "bun:test";
import {
  appendTopLevelTestCases,
  classMethodParameters,
  ensureConstantTypeImport,
  ensureEnumImport,
  ensureImportDeclaration,
  ensureNamedImport,
  ensureNamespaceImport,
  hasClassMethod,
  hasConstantInputField,
  hasDictionaryEndpointEntry,
  hasDictionaryModelField,
  hasSignalFactoryEntry,
  hasSourceParseErrors,
  insertClassMethod,
  insertDictionaryEndpointEntry,
  insertDictionaryEnum,
  insertDictionaryModelField,
  insertIntoObject,
  insertLightProjectionField,
  insertSignalFactoryEntry,
  inspectDictionaryStructure,
} from "./source";

describe("inspectDictionaryStructure", () => {
  test("preserves protected dictionary chain order around the model object", () => {
    const structure = inspectDictionaryStructure(
      `
import { modelDictionary } from "akanjs/dictionary";
import type { Article, ArticleSlice } from "./article.constant";

export const dictionary = modelDictionary(["en", "ko"])
  .of((t) => t(["Article", "Article"]))
  .model<Article>((t) => ({
    title: t(["Title", "제목"]),
  }))
  .slice<ArticleSlice>((fn) => ({
    inPublic: fn(["Article In Public", "Article 공개"]),
  }))
  .enum<ArticleStatus>("articleStatus", (t) => ({}))
  .error({})
  .translate({});
`,
      "Article",
    );

    expect(structure).toMatchObject({
      parseValid: true,
      modelObjectFound: true,
      chainOrderValid: true,
      fields: ["title"],
    });
    expect(structure.chainMethods).toEqual(["modelDictionary", "of", "model", "slice", "enum", "error", "translate"]);
  });

  test("reports broken dictionary chain order even when the field remains inside model", () => {
    const structure = inspectDictionaryStructure(
      `
import { modelDictionary } from "akanjs/dictionary";
import type { Article, ArticleSlice } from "./article.constant";

export const dictionary = modelDictionary(["en", "ko"])
  .slice<ArticleSlice>((fn) => ({
    inPublic: fn(["Article In Public", "Article 공개"]),
  }))
  .model<Article>((t) => ({
    title: t(["Title", "제목"]),
  }))
  .translate({})
  .error({});
`,
      "Article",
    );

    expect(structure).toMatchObject({
      parseValid: true,
      modelObjectFound: true,
      chainOrderValid: false,
      fields: ["title"],
    });
    expect(structure.chainMethods).toEqual(["modelDictionary", "slice", "model", "translate", "error"]);
  });
});

describe("insertClassMethod", () => {
  test("inserts a method into an empty service class body", () => {
    const content = `import { serve } from "akanjs/service";
import * as db from "../db";
export class BannerService extends serve(db.banner, () => ({})) {}
`;
    const next = insertClassMethod(content, "BannerService", "  async archive() {\n    return true;\n  }");
    expect(next).not.toBeNull();
    expect(hasSourceParseErrors(next as string, "service.ts")).toBe(false);
    expect(hasClassMethod(next as string, "BannerService", "archive")).toBe(true);
  });

  test("inserts a method into a populated service class body", () => {
    const content = `import { serve } from "akanjs/service";
import * as db from "../db";
export class NotificationService extends serve(db.notification, () => ({})) {
  async subscribe(token: string) {
    return token;
  }
}
`;
    const next = insertClassMethod(content, "NotificationService", "  async archive() {\n    return true;\n  }");
    expect(next).not.toBeNull();
    expect(hasSourceParseErrors(next as string, "service.ts")).toBe(false);
    expect(hasClassMethod(next as string, "NotificationService", "archive")).toBe(true);
    expect(hasClassMethod(next as string, "NotificationService", "subscribe")).toBe(true);
  });

  test("returns null when the class is not found", () => {
    expect(insertClassMethod("export class Other {}", "MissingService", "  x() {}")).toBeNull();
  });
});

describe("insertSignalFactoryEntry", () => {
  const mutationEntry =
    "archive: mutation(Boolean)\n    .exec(async function () {\n      return await this.bannerService.archive();\n    }),";

  test("adds mutation param when the endpoint factory has no params", () => {
    const content = `import { endpoint } from "akanjs/signal";
import * as srv from "../srv";
export class BannerEndpoint extends endpoint(srv.banner, () => ({})) {}
`;
    const next = insertSignalFactoryEntry(content, "BannerEndpoint", "archive", mutationEntry, {
      mode: "destructure",
      name: "mutation",
    });
    expect(next).not.toBeNull();
    expect(hasSourceParseErrors(next as string, "signal.ts")).toBe(false);
    expect(hasSignalFactoryEntry(next as string, "BannerEndpoint", "archive")).toBe(true);
    expect(next as string).toContain("{ mutation }");
  });

  test("extends an existing destructured param without dropping siblings", () => {
    const content = `import { endpoint } from "akanjs/signal";
import * as srv from "../srv";
export class BannerEndpoint extends endpoint(srv.banner, ({ pubsub, query }) => ({
  existing: query(String).exec(async function () {
    return "x";
  }),
})) {}
`;
    const next = insertSignalFactoryEntry(content, "BannerEndpoint", "archive", mutationEntry, {
      mode: "destructure",
      name: "mutation",
    });
    expect(next).not.toBeNull();
    expect(hasSourceParseErrors(next as string, "signal.ts")).toBe(false);
    expect(next as string).toContain("{ pubsub, query, mutation }");
    expect(hasSignalFactoryEntry(next as string, "BannerEndpoint", "archive")).toBe(true);
    expect(hasSignalFactoryEntry(next as string, "BannerEndpoint", "existing")).toBe(true);
  });

  test("adds the init param to a slice factory and inserts the slice entry", () => {
    const content = `import { slice, Admin, Public } from "akanjs/signal";
import * as srv from "../srv";
export class BannerSlice extends slice(srv.banner, { guards: { root: Admin, get: Public, cru: Admin } }, () => ({})) {}
`;
    const sliceEntry =
      "inPublic: init()\n    .exec(function () {\n      return this.bannerService.queryInPublic();\n    }),";
    const next = insertSignalFactoryEntry(content, "BannerSlice", "inPublic", sliceEntry, {
      mode: "positional",
      name: "init",
    });
    expect(next).not.toBeNull();
    expect(hasSourceParseErrors(next as string, "signal.ts")).toBe(false);
    expect(next as string).toContain("(init) =>");
    expect(hasSignalFactoryEntry(next as string, "BannerSlice", "inPublic")).toBe(true);
  });

  test("is idempotent when the entry already exists", () => {
    const content = `import { endpoint } from "akanjs/signal";
import * as srv from "../srv";
export class BannerEndpoint extends endpoint(srv.banner, ({ mutation }) => ({
  archive: mutation(Boolean).exec(async function () {
    return true;
  }),
})) {}
`;
    const next = insertSignalFactoryEntry(content, "BannerEndpoint", "archive", mutationEntry, {
      mode: "destructure",
      name: "mutation",
    });
    expect(next).toBe(content);
  });
});

describe("import editing", () => {
  const signal = `import { endpoint, internal, slice } from "akanjs/signal";

import * as srv from "../srv";
`;

  test("adds a name in bun fmt's order and keeps a type modifier", () => {
    const content = 'import { type Dayjs, dayjs } from "akanjs/base";\n';

    expect(ensureNamedImport(content, "akanjs/base", "ID")).toBe(
      'import { type Dayjs, dayjs, ID } from "akanjs/base";\n',
    );
    expect(ensureNamedImport(signal, "akanjs/signal", "None")).toContain(
      'import { endpoint, internal, None, slice } from "akanjs/signal";',
    );
  });

  test("never adds a value name to a type-only import", () => {
    const next = ensureNamedImport('import type { Guard } from "akanjs/signal";\n', "akanjs/signal", "Public");

    expect(next).toContain('import type { Guard } from "akanjs/signal";');
    expect(next).toContain('import { Public } from "akanjs/signal";');
  });

  test("takes a name for imported only where it is imported as a value, and adds it once", () => {
    const enumOf = 'import { enumOf } from "akanjs/base";\n';
    const via = 'import { via } from "akanjs/constant";\n';
    for (const [content, expected] of [
      ["", `${enumOf}\n`],
      [`// enumOf comes later\n${via}`, `// enumOf comes later\n${enumOf}${via}`],
      [`${via}// import { enumOf } from "akanjs/base";\n`, `${enumOf}${via}// import { enumOf } from "akanjs/base";\n`],
      ['import { type enumOf } from "akanjs/base";\n', enumOf],
      ['import {\n  dayjs,\n  Int,\n} from "akanjs/base";\n', 'import { dayjs, enumOf, Int } from "akanjs/base";\n'],
      ["import { Int } from 'akanjs/base';\n", "import { enumOf, Int } from 'akanjs/base';\n"],
      ["import { enumOf } from 'akanjs/base';\n", "import { enumOf } from 'akanjs/base';\n"],
      [`import { Int } from "akanjs/base";\n${enumOf}`, `import { Int } from "akanjs/base";\n${enumOf}`],
    ] as const)
      expect([content, ensureEnumImport(content)]).toEqual([content, expected]);
  });

  test("imports a constant's type once, whichever way the dictionary names the file", () => {
    const add = (content: string) => ensureConstantTypeImport(content, "./memo.constant", "MemoKind");
    for (const content of [
      'import type { Memo, MemoKind } from "./memo.constant";\n',
      'import { type Memo, type MemoKind } from "./memo.constant";\n',
      'import { MemoKind } from "./memo.constant";\n',
      "import type { MemoKind } from './memo.constant';\n",
      'import type {\n  // its kinds\n  MemoKind,\n} from "./memo.constant";\n',
    ])
      expect(add(content)).toBe(content);
    expect(add('import type {\n  Memo,\n  MemoInsight,\n} from "./memo.constant";\n')).toBe(
      'import type { Memo, MemoInsight, MemoKind } from "./memo.constant";\n',
    );
    expect(add('import { modelDictionary } from "akanjs/dictionary";\n\nexport {};\n')).toBe(
      'import { modelDictionary } from "akanjs/dictionary";\n\nimport type { MemoKind } from "./memo.constant";\n\nexport {};\n',
    );
  });

  test("imports a namespace once, in either quotes", () => {
    for (const content of ["import * as cnst from '../cnst';\n", 'import * as cnst from "../cnst";\n'])
      expect(ensureNamespaceImport(content, "../cnst", "cnst")).toBe(content);
    expect(ensureNamespaceImport('import type * as srv from "../srv";\n', "../srv", "srv", { isType: true })).toBe(
      'import type * as srv from "../srv";\n',
    );
    expect(ensureNamespaceImport("", "../srv", "srv", { isType: true })).toBe(
      'import type * as srv from "../srv";\n\n',
    );
  });

  test("puts a new declaration in its chunk, in source order", () => {
    const withPackages = ensureNamedImport(
      ensureNamedImport(signal, "akanjs/base", "ID"),
      "@libs/shared/srvkit",
      "Admin",
    );
    const withRelative = ensureImportDeclaration(withPackages, "../cnst", "* as cnst");

    expect(withRelative).toBe(`import { Admin } from "@libs/shared/srvkit";
import { ID } from "akanjs/base";
import { endpoint, internal, slice } from "akanjs/signal";

import * as cnst from "../cnst";
import * as srv from "../srv";
`);
    expect(
      ensureImportDeclaration('import { serve } from "akanjs/service";\n\nexport {};\n', "../srv", "type * as srv"),
    ).toBe('import { serve } from "akanjs/service";\n\nimport type * as srv from "../srv";\n\nexport {};\n');
  });
});

describe("dictionary endpoint entries", () => {
  const dictionary = `export const dictionary = modelDictionary(["en", "ko"])
  .slice<TaskSlice>((fn) => ({}))
  .endpoint<TaskEndpoint>((fn) => ({}))
  .error({})
  .translate({});
`;

  test("inserts an entry into the endpoint stage and finds it again", () => {
    const next = insertDictionaryEndpointEntry(
      dictionary,
      "Task",
      "archiveTask",
      'archiveTask: fn(["Archive", "보관"]),',
    );

    expect(next).toContain('.endpoint<TaskEndpoint>((fn) => ({\n    archiveTask: fn(["Archive", "보관"]),\n  }))');
    expect(hasDictionaryEndpointEntry(next ?? "", "Task", "archiveTask")).toBe(true);
    expect(hasDictionaryEndpointEntry(dictionary, "Task", "archiveTask")).toBe(false);
  });

  test("answers null when the dictionary has no endpoint stage for the model", () => {
    expect(insertDictionaryEndpointEntry(dictionary, "Note", "pinNote", "pinNote: fn([]),")).toBeNull();
  });
});

describe("insertDictionaryEnum", () => {
  const dictionary = (tail: string) => `import { modelDictionary } from "akanjs/dictionary";

import type { Task } from "./task.constant";

// Stages: .model() field labels, .enum() value labels, .error() messages, .translate() UI messages.

export const dictionary = modelDictionary(["en", "ko"])
  .of((t) => t(["Task", "할 일"]))
  .model<Task>((t) => ({
    title: t(["Title", "제목"]),
  }))${tail};
`;

  test("inserts before the chain's own .error() stage, not a comment that names it", () => {
    const next = insertDictionaryEnum(
      dictionary(`
  .error({ notFound: ["Not found", "없음"] })
  .translate({})`),
      "TaskPriority",
      "taskPriority",
      ["low", "high"],
    );
    expect(next).not.toBeNull();
    expect(hasSourceParseErrors(next ?? "", "task.dictionary.ts")).toBe(false);
    expect(next?.split("\n").slice(-7)).toEqual([
      '  .enum<TaskPriority>("taskPriority", (t) => ({',
      '    low: t(["Low", "Low"]),',
      '    high: t(["High", "High"]),',
      "  }))",
      '  .error({ notFound: ["Not found", "없음"] })',
      "  .translate({});",
      "",
    ]);
    expect(inspectDictionaryStructure(next ?? "", "Task").chainOrderValid).toBe(true);
  });

  test("appends to the end of a chain with no later stage", () => {
    const next = insertDictionaryEnum(dictionary(""), "TaskPriority", "taskPriority", ["low"]);
    expect(hasSourceParseErrors(next ?? "", "task.dictionary.ts")).toBe(false);
    expect(next).toContain(
      '  }))\n  .enum<TaskPriority>("taskPriority", (t) => ({\n    low: t(["Low", "Low"]),\n  }));\n',
    );
  });

  test("leaves an existing enum stage alone and refuses a file that does not parse", () => {
    const withEnum = insertDictionaryEnum(dictionary(""), "TaskPriority", "taskPriority", ["low"]) ?? "";
    expect(insertDictionaryEnum(withEnum, "TaskPriority", "taskPriority", ["low"])).toBe(withEnum);
    expect(
      insertDictionaryEnum("export const dictionary = modelDictionary([", "TaskPriority", "taskPriority", ["low"]),
    ).toBeNull();
  });
});

describe("a field added to an object that is not one property a line", () => {
  const inputOf = (object: string) =>
    `export class TaskInput extends via((field) => (${object})) {}\nexport class Next {}\n`;
  const withDue = (object: string) => insertIntoObject(inputOf(object), "TaskInput", "due: field(Date),");

  test.each([
    ["on one line", "{ name: field(String) }", "{ name: field(String), due: field(Date) }"],
    ["on one line with a comma", "{ name: field(String), }", "{ name: field(String), due: field(Date), }"],
    ["with no comma at the end", "{\n  name: field(String)\n}", "{\n  name: field(String),\n  due: field(Date),\n}"],
    ["closed on its last line", "{\n  name: field(String) }", "{\n  name: field(String), due: field(Date) }"],
    [
      "with a comment behind the last field",
      "{\n  tags: field([String], {\n    default: [],\n  }), // free text\n}",
      "{\n  tags: field([String], {\n    default: [],\n  }), // free text\n  due: field(Date),\n}",
    ],
    ["holding a spread alone", "{ ...dated }", "{ ...dated, due: field(Date) }"],
    [
      "ending in a spread",
      "{\n  name: field(String),\n  ...dated,\n}",
      "{\n  name: field(String),\n  ...dated,\n  due: field(Date),\n}",
    ],
  ])("%s", (_, before, after) => {
    const next = withDue(before);
    expect(next).toBe(inputOf(after));
    expect(hasConstantInputField(next ?? "", "TaskInput", "due")).toBe(true);
  });

  test("takes its place in the order there too", () => {
    expect(
      insertIntoObject(inputOf("{ name: field(String), status: field(String) }"), "TaskInput", "title: field(String),"),
    ).toBe(inputOf("{ name: field(String), title: field(String), status: field(String) }"));
  });

  test("in a dictionary and in a signal", () => {
    const dictionary = `export const dictionary = modelDictionary(["en", "ko"]).model<Task>((t) => ({ name: t(["Name", "이름"]) })).error({});\n`;
    const next = insertDictionaryModelField(dictionary, "Task", "due");
    expect(next).toContain(
      `({ name: t(["Name", "이름"]), due: t(["Due", "마감일"]).desc(["Enter due.", "마감일 값을 입력합니다."]) }))`,
    );
    expect(hasDictionaryModelField(next ?? "", "Task", "due")).toBe(true);
    expect(
      insertSignalFactoryEntry(
        `export class TaskSlice extends slice(srv.task, { guards: {} }, (init) => ({ inPublic: init() })) {}\n`,
        "TaskSlice",
        "inParty",
        "inParty: init(),",
        { mode: "positional", name: "init" },
      ),
    ).toContain("({ inPublic: init(), inParty: init() }))");
  });
});

describe("insertLightProjectionField", () => {
  const lightOf = (projection: string) =>
    `export class LightTask extends via(TaskObject, ${projection}, (resolve) => ({})) {}\n`;

  test.each([
    ["none", "[] as const", '["due"] as const'],
    ["one line", '["name"] as const', '["name", "due"] as const'],
    ["a spread", '[...base, "name"] as const', '[...base, "name", "due"] as const'],
    ["a spread at the end", '["name", ...base]', '["name", ...base, "due"]'],
    [
      "a line each, with a comment",
      '[\n  "name", // shown first\n  "status",\n] as const',
      '[\n  "name", // shown first\n  "status",\n  "due",\n] as const',
    ],
  ])("adds the field behind what is there: %s", (_, before, after) => {
    expect(insertLightProjectionField(lightOf(before), "Task", "due")).toBe(lightOf(after));
  });
});

describe("the languages of a dictionary", () => {
  const dictionaryOf = (languages: string) =>
    `export const dictionary = modelDictionary(${languages})\n  .model<Task>((t) => ({}))\n  .error({});\n`;

  test.each([
    ['["en"]', 't(["Due"]).desc(["Enter due."])', 'low: t(["Low"])'],
    ['["ko", "en"]', 't(["마감일", "Due"]).desc(["마감일 값을 입력합니다.", "Enter due."])', 'low: t(["Low", "Low"])'],
    [
      '["en", "ko", "ja"]',
      't(["Due", "마감일", "Due"]).desc(["Enter due.", "마감일 값을 입력합니다.", "Enter due."])',
      'low: t(["Low", "Low", "Low"])',
    ],
  ])("%s gets one text each", (languages, field, value) => {
    expect(insertDictionaryModelField(dictionaryOf(languages), "Task", "due")).toContain(`due: ${field},`);
    expect(insertDictionaryEnum(dictionaryOf(languages), "TaskLevel", "taskLevel", ["low"])).toContain(`${value},`);
  });

  test("a value that is no identifier is a quoted key", () => {
    const next = insertDictionaryEnum(dictionaryOf('["en"]'), "TaskState", "taskState", [
      "in-progress",
      "2d",
      "default",
    ]);
    expect(hasSourceParseErrors(next ?? "", "task.dictionary.ts")).toBe(false);
    expect(next).toContain(
      '    "in-progress": t(["In Progress"]),\n    "2d": t(["2d"]),\n    default: t(["Default"]),\n',
    );
  });
});

describe("classMethodParameters", () => {
  test("reads names and which parameters a caller may leave out", () => {
    const content = `export class NoteService {
  async pushNote(taskId: string, note?: string, retries = 3) {}
}`;

    expect(classMethodParameters(content, "NoteService", "pushNote")).toEqual([
      { name: "taskId", optional: false },
      { name: "note", optional: true },
      { name: "retries", optional: true },
    ]);
    expect(classMethodParameters(content, "NoteService", "missing")).toBeNull();
  });
});

describe("appendTopLevelTestCases", () => {
  const render = (itName: string, indent: string) => [`${indent}${itName}.todo("archives");`];

  test("appends inside the outermost describe with the runner name the file imports", () => {
    const content = `import { describe, expect, test } from "bun:test";

describe("Task Signal", () => {
  test("creates", () => {
    expect(1).toBe(1);
  });
});
`;

    expect(appendTopLevelTestCases(content, "Task Signal", render))
      .toBe(`import { describe, expect, test } from "bun:test";

describe("Task Signal", () => {
  test("creates", () => {
    expect(1).toBe(1);
  });
  test.todo("archives");
});
`);
  });

  test("adds a describe when the file has none", () => {
    const next = appendTopLevelTestCases('import { expect } from "bun:test";\n', "Task Signal", render);

    expect(next).toBe(`import { describe, expect, it } from "bun:test";

describe("Task Signal", () => {
  it.todo("archives");
});
`);
  });
});
