import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { modelDictionary, serviceDictionary } from "./dictInfo";
import { DictionaryLookup } from "./DictionaryLookup";
import { DictionaryRegistry } from "./dictionaryRegistry";
import { DictionaryTree } from "./dictionaryTree";
import { makeTrans } from "./trans";

const languages = ["en", "ko"] as [string, string];
const envNames = ["AKAN_PUBLIC_DEFAULT_LOCALE", "AKAN_PUBLIC_LOCALES"] as const;
const outer = Object.fromEntries(envNames.map((name) => [name, process.env[name]]));

const library = () => ({
  task: {
    dict: modelDictionary(languages)
      .of((t) => t(["Task", "작업"]))
      .endpoint((fn) => ({ openTask: fn(["Open", "열기"]).desc(["Opens a task", "작업을 연다"]) }))
      .error({ late: ["{days} days late", "{days}일 늦음"] })
      .translate({ "tab.all": ["All", "전체"], left: ["{n, plural, one {# task} other {# tasks}}", "{n}개"] }),
  } as never,
});

const app = () => ({
  ...library(),
  shop: { dict: serviceDictionary(["en"] as [string]).translate({ title: ["Shop"] }) } as never,
});

beforeEach(() => {
  DictionaryRegistry.clear();
  process.env.AKAN_PUBLIC_DEFAULT_LOCALE = "en";
  process.env.AKAN_PUBLIC_LOCALES = "en,ko,ja";
});

afterEach(() => {
  DictionaryRegistry.clear();
  for (const name of envNames)
    if (outer[name] === undefined) delete process.env[name];
    else process.env[name] = outer[name];
});

describe("an app's own texts over its dictionaries", () => {
  test("add a language and reword a text, and what they lack is the default locale's", () => {
    const { translate, getAllDictionary } = makeTrans(app(), {
      texts: {
        ja: { "task.error.late": "{days}日遅れ", "task.tab.all": "すべて", "shop.title": "店", "task.modelName": "" },
        ko: { "task.modelName": "할 일" },
      },
    });
    expect(translate("ja", "task.error.late" as never, { days: 3 })).toBe("3日遅れ");
    expect(translate("ja", "task.tab.all" as never)).toBe("すべて");
    expect(translate("ja", "shop.title" as never)).toBe("店");
    expect(translate("ja", "task.modelName" as never)).toBe("Task");
    expect(translate("ja", "task.left" as never, { n: 1 })).toBe("1 task");
    expect(translate("ko", "task.modelName" as never)).toBe("할 일");
    expect(translate("en", "task.modelName" as never)).toBe("Task");
    expect(getAllDictionary().ja).toEqual({
      shop: { title: { t: "店" } },
      task: { error: { late: { t: "{days}日遅れ" } }, "tab.all": { t: "すべて" } },
    });
  });

  test("reach a library's own translate and an MCP answer, and never the library's tree", () => {
    const { translate } = makeTrans(library());
    const before = structuredClone(DictionaryRegistry.getRoot());
    makeTrans(app(), {
      texts: { ja: { "task.error.late": "{days}日遅れ" }, ko: { "task.error.late": "{days}일 지남" } },
    });
    expect(translate("ja", "task.error.late" as never, { days: 2 })).toBe("2日遅れ");
    expect(translate("ko", "task.error.late" as never, { days: 2 })).toBe("2일 지남");
    expect(new DictionaryLookup("ja").find("task.error.late")).toEqual({ text: "{days}日遅れ", language: "ja" });
    expect(new DictionaryLookup("ja").find("task.modelName")).toEqual({ text: "Task", language: "en" });
    DictionaryRegistry.clear();
    makeTrans(library());
    expect(DictionaryRegistry.getRoot()).toEqual(before);
  });

  test("a default locale that is a file shows any other language before the key", () => {
    process.env.AKAN_PUBLIC_DEFAULT_LOCALE = "ja";
    const { translate, getAllDictionary } = makeTrans(app(), {
      texts: { ja: { "task.modelName": "タスク" } },
      defaultLocale: "ja",
    });
    expect(translate("ja", "task.modelName" as never)).toBe("タスク");
    expect(translate("ja", "task.tab.all" as never)).toBe("All");
    expect(translate("ja", "task.gone" as never)).toBe("task.gone");
    expect(getAllDictionary().ja?.task).toMatchObject({
      modelName: { t: "タスク" },
      left: { t: "{n, plural, one {# task} other {# tasks}}", "@lang": "en" },
      "tab.all": { t: "All" },
    });
    expect(DictionaryTree.coverage(DictionaryRegistry.getRoot(), ["ja"])[0]?.texts.written).toBe(1);
  });

  test("pass over a key no dictionary has, one every object inherits included", () => {
    const { getAllDictionary } = makeTrans(library(), {
      texts: { ja: { "task.gone": "x", constructor: "x", "task.__proto__.late": "x", "task.constructor": "x" } },
    });
    expect(getAllDictionary().ja).toEqual({});
  });
});

describe("DictionaryTree", () => {
  test("counts what a visitor meets apart from what describes the API", () => {
    makeTrans(app(), { texts: { ja: { "task.error.late": "{days}日遅れ", "task.signal.openTask.desc": "開く" } } });
    const root = DictionaryRegistry.getRoot();
    const every = DictionaryTree.texts(root.en ?? {});
    const api = every.filter(({ path }) => DictionaryTree.isApiText(path));
    expect(every.map(({ key }) => key)).toContain("task.tab.all");
    expect(api.map(({ key }) => key)).toContain("task.signal.openTask.desc");
    expect(api.map(({ key }) => key)).not.toContain("task.signal.openTask");
    const total = { texts: every.length - api.length, api: api.length };
    expect(DictionaryTree.coverage(DictionaryRegistry.getRoot(), ["en", "ko", "ja", "fr"])).toEqual([
      {
        locale: "en",
        texts: { written: total.texts, total: total.texts },
        api: { written: total.api, total: total.api },
      },
      {
        locale: "ko",
        texts: { written: total.texts - 1, total: total.texts },
        api: { written: total.api, total: total.api },
      },
      { locale: "ja", texts: { written: 1, total: total.texts }, api: { written: 1, total: total.api } },
      { locale: "fr", texts: { written: 0, total: total.texts }, api: { written: 0, total: total.api } },
    ]);
  });
});
