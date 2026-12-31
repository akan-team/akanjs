import { describe, expect, test } from "bun:test";
import { StoredFields } from "./storedFields";

const owners = ["apps/shop", "libs/shared"];
const taskFile = "apps/shop/lib/task/task.constant.ts";

const model = (name: string, fields: string, { object = "", from = "" } = {}) => `
${from}
export class ${name}Input extends via((field) => ({ ${fields} })) {}
export class ${name}Object extends via(${name}Input, (field) => ({ ${object} })) {}
export class Light${name} extends via(${name}Object, ["id"] as const, (resolve) => ({ score: resolve(Int) })) {}
export class ${name} extends via(${name}Object, Light${name}, (resolve) => ({ rank: resolve(Int) })) {}
export class ${name}Insight extends via(${name}, (field) => ({ total: field(Int, { default: 0 }) })) {}
`;

const shared = {
  "apps/shop/lib/user/user.constant.ts": model("User", "name: field(String)"),
  "apps/shop/lib/org/org.constant.ts": model("Org", "name: field(String)"),
  "apps/shop/lib/__scalar/address/address.constant.ts": `
export class Address extends via((field) => ({ city: field(String), zip: field(String).optional() })) {}
export class Place extends via((field) => ({ city: field(String), zip: field(String).optional() })) {}
export class Spot extends via((field) => ({ at: field(Date, { default: () => dayjs() }), tags: field([String]) })) {}
export class TaskStatus extends enumOf("taskStatus", ["open", "done"] as const) {}`,
};
type Files = Record<string, string>;

const between = (before: Files, after: Files, of = owners) => {
  const base = new StoredFields(new Map(Object.entries(before)));
  return StoredFields.changesBetween(base, new StoredFields(new Map(Object.entries(after)), base), of);
};
const told = (changes: ReturnType<typeof between>) =>
  changes.map(({ kind, holder, field, was, type }) => `${kind} ${holder}.${was ? `${was} > ` : ""}${field} ${type}`);
const task = (before: string, after: string) =>
  told(between({ ...shared, [taskFile]: model("Task", before) }, { ...shared, [taskFile]: model("Task", after) }));

const spread = { input: "...task.inputs", object: "...task.objects", light: "...task.lights", full: "...task.models" };
const named = {
  input: "shared.TaskInput",
  object: "shared.TaskObject",
  light: "shared.LightTask",
  full: "shared.Task",
};
const extending = (from: typeof spread, input = "", object = "") => `
import { task } from "../__lib/lib.constant";
export class TaskInput extends via((field) => ({ ${input} }), ${from.input}) {}
export class TaskObject extends via(TaskInput, (field) => ({ ${object} }), ${from.object}) {}
export class LightTask extends via(TaskObject, ["id"] as const, (resolve) => ({}), ${from.light}) {}
export class Task extends via(TaskObject, LightTask, (resolve) => ({}), ${from.full}) {}`;

describe("StoredFields", () => {
  test.each([
    [
      "a rename",
      "title: field(String)",
      'heading: field(String, { default: "" })',
      ["renamed Task.title > heading String"],
    ],
    [
      "two renames of one type, by their place",
      "title: field(String), note: field(String), count: field(Int)",
      "heading: field(String), memo: field(String), count: field(Int)",
      ["renamed Task.title > heading String", "renamed Task.note > memo String"],
    ],
    ["a new type", "count: field(Int)", "count: field(String)", ["retyped Task.Int > count String"]],
    [
      "one value that becomes a list",
      "tag: field(String)",
      "tag: field([String])",
      ["retyped Task.String > tag [String]"],
    ],
    [
      "a relation to another model",
      "by: field(LightUser)",
      "by: field(LightOrg)",
      ["retyped Task.LightUser > by LightOrg"],
    ],
    ["a value that becomes a scalar", "at: field(String)", "at: field(Address)", ["retyped Task.String > at Address"]],
    ["a required field", "a: field(Int)", "a: field(Int), org: field(LightOrg)", ["required Task.org LightOrg"]],
    [
      "a required scalar with a field that names no value",
      "a: field(Int)",
      "a: field(Int), home: field(Address)",
      ["required Task.home Address"],
    ],
    [
      "an optional field that becomes required",
      "a: field(ID).optional()",
      "a: field(ID)",
      ["required Task.optional > a ID"],
    ],
  ])("names %s", (_, before, after, expected) => {
    expect(task(before, after)).toEqual(expected);
  });

  test.each([
    ["a removed field", "a: field(Int), note: field(String)", "a: field(Int)"],
    [
      "a feature replaced by another",
      "a: field(Int), x: field(String), y: field(String), z: field(String)",
      'a: field(Int), p: field(String, { default: "" }), q: field(String).optional()',
    ],
    [
      "a new field that names its value",
      "a: field(Int)",
      "a: field(Int), b: field(Int, { default: 0 }), c: field(Date).optional()",
    ],
    [
      "a new hidden or secret field",
      "a: field(Int)",
      "a: field(Int), b: field.hidden(String), c: field.secret(String)",
    ],
    ["a new list or map", "a: field(Int)", "a: field(Int), b: field([LightUser]), c: field(Map, { of: Int })"],
    ["a new scalar that names every value", "a: field(Int)", "a: field(Int), spot: field(Spot)"],
    ["a wider number", "a: field(Int)", "a: field(Float)"],
    ["a string that becomes an enum", "a: field(String)", 'a: field(TaskStatus, { default: "open" })'],
    ["an id that becomes a relation", "by: field(ID)", "by: field(LightUser)"],
    ["a light relation that becomes a full one", "by: field(LightUser)", "by: field(User)"],
    ["a scalar class that only got another name", "at: field(Address)", "at: field(Place)"],
    ["a type this cannot find", "a: field(String)", "a: field(RichText)"],
    ["options it cannot read", "a: field(Int)", "a: field(Int), b: field(Int, limits), c: field(Int, { ...limits })"],
    ["fields that change places", "a: field(Int), b: field(String)", "b: field(String), a: field(Int)"],
  ])("says nothing of %s", (_, before, after) => {
    expect(task(before, after)).toEqual([]);
  });

  test.each([
    ["a value taken out", '["open", "done"]', ["narrowed Task.held > state TaskState"]],
    ["two values that got other names", '["new", "held", "closed"]', ["narrowed Task.open, done > state TaskState"]],
    ["a value put in, and another order", '["done", "late", "held", "open"]', []],
    ["a list it cannot read whole", '[...Other.values, "open"]', []],
  ])("compares the values of an enum: %s", (_, values, expected) => {
    const file = (list: string) => ({
      [taskFile]: model("Task", 'state: field(TaskState, { default: "open" })', {
        from: `export class TaskState extends enumOf("taskState", ${list} as const) {}`,
      }),
    });
    expect(told(between(file('["open", "held", "done"]'), file(values)))).toEqual(expected);
    expect(told(between(file(values), file(values)))).toEqual([]);
  });

  describe.each([
    ["spreads its classes", spread],
    ["names its classes", named],
  ])("with an app that extends a library's model and %s", (_, from) => {
    const lib = (fields: string) => ({ "libs/shared/lib/task/task.constant.ts": model("Task", fields) });
    const own = (input: string, object = "") => ({ [taskFile]: extending(from, input, object) });

    test("says nothing of a field that moves between the classes a model is made of, the library's included", () => {
      expect(
        between(
          { ...lib("a: field(Int)"), ...own("b: field(Int)") },
          { ...lib("a: field(Int), b: field(Int)"), ...own("") },
        ),
      ).toEqual([]);
      expect(
        between(
          { ...lib("a: field(Int), b: field(Int)"), ...own("") },
          { ...lib("a: field(Int)"), ...own("", "b: field(Int)") },
        ),
      ).toEqual([]);
      expect(between({ ...lib(""), ...own("b: field(Int)") }, { ...lib(""), ...own("", "b: field(Int)") })).toEqual([]);
    });

    test("names what the library changes, once and in the library's file", () => {
      const changes = between(
        { ...lib("a: field(Int), n: field(Int)"), ...own("b: field(Date)") },
        { ...lib("z: field(Int), n: field(String), org: field(ID)"), ...own("b: field(Date)") },
      );
      expect(told(changes)).toEqual(["retyped Task.Int > n String", "renamed Task.a > z Int", "required Task.org ID"]);
      expect(new Set(changes.map(({ file }) => file))).toEqual(new Set(["libs/shared/lib/task/task.constant.ts"]));
    });

    test("names the required field an app adds as it begins to extend the model", () => {
      const before = lib("title: field(String)");
      expect(told(between(before, { ...before, ...own("org: field(ID)") }))).toEqual(["required Task.org ID"]);
    });
  });

  test("reads every library a spread takes the model from, and one library that extends another's", () => {
    const util = (fields: string) => ({ "libs/util/lib/task/task.constant.ts": model("Task", fields) });
    const above = (input: string) => ({ "libs/shared/lib/task/task.constant.ts": extending(spread, input) });
    const [before, after] = [
      { ...util("a: field(Int)"), ...above("b: field(Date)") },
      { ...util("z: field(Int)"), ...above("c: field(Date)") },
    ];
    const renames = ["renamed Task.a > z Int", "renamed Task.b > c Date"];
    for (const libs of [
      ["libs/shared", "libs/util"],
      ["libs/util", "libs/shared"],
    ]) {
      const app = { [taskFile]: extending(spread, "") };
      expect(told(between(before, after, ["apps/shop", ...libs])).toSorted()).toEqual(renames);
      expect(told(between({ ...before, ...app }, { ...after, ...app }, ["apps/shop", ...libs])).toSorted()).toEqual(
        renames,
      );
    }
  });

  test("proves nothing from a class it cannot read whole, but still names a field that changed its type", () => {
    expect(task("a: field(Int), title: field(String)", "a: field(String), ...common")).toEqual([
      "retyped Task.Int > a String",
    ]);
    const partly = (parent: string, fields: string) => ({
      [taskFile]: `export class TaskObject extends via(${parent}, (field) => ({ ${fields} })) {}
export class Task extends via(TaskObject, (field) => ({})) {}`,
    });
    expect(between(partly("elsewhere.Base", "a: field(Int)"), partly("elsewhere.Base", "b: field(Int)"))).toEqual([]);
    const unread = (fields: string) => ({ [taskFile]: extending(spread, fields) });
    expect(between(unread("a: field(Int)"), unread("b: field(Int)"))).toEqual([]);
  });

  test("names a scalar's field once, with every model that stores it, and none that no model does", () => {
    const files = (address: string) => ({
      "apps/shop/lib/__scalar/address/address.constant.ts": `export class Address extends via((field) => ({ ${address} })) {}`,
      "apps/shop/lib/user/user.constant.ts": model("User", "home: field(Address)", {
        from: 'import { Address } from "../__scalar/address/address.constant";',
      }),
      [taskFile]: model("Task", "stops: field([Address])"),
      "apps/shop/lib/__scalar/answer/answer.constant.ts": `export class Answer extends via((field) => ({ ${address} })) {}`,
    });
    const changes = between(files("city: field(String)"), files("town: field(String)"));
    expect(told(changes)).toEqual(["renamed Address.city > town String"]);
    expect(changes[0]?.rows.toSorted()).toEqual(["Task.stops", "User.home"]);
    expect(changes[0]?.file).toBe("apps/shop/lib/__scalar/address/address.constant.ts");
  });

  test("tells a library's model from an app's own of the same name", () => {
    const lib = { "libs/shared/lib/task/task.constant.ts": model("Task", "title: field(String)") };
    expect(between(lib, { ...lib, [taskFile]: model("Task", "heading: field(String), org: field(ID)") })).toEqual([]);
  });

  test("says nothing of a model that is new, gone or renamed, nor of what refers to one", () => {
    const refers = (type: string) => ({ [taskFile]: model("Task", `by: field(${type})`) });
    const user = { "apps/shop/lib/user/user.constant.ts": model("User", "name: field(String)") };
    const account = { "apps/shop/lib/account/account.constant.ts": model("Account", "title: field(Int)") };
    expect(between({ ...user, ...refers("LightUser") }, { ...account, ...refers("LightAccount") })).toEqual([]);
  });
});
