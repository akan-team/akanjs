import { describe, expect, test } from "bun:test";
import { ListEqualScanner } from "./listEqualScanner";
import { WorkspaceSourceFiles } from "./workspaceSourceFiles";

const constant = "apps/shop/lib/order/order.constant.ts";
const document = "apps/shop/lib/order/order.document.ts";
const service = "apps/shop/lib/order/order.service.ts";
const files = {
  [constant]: `import { Address } from "../__scalar/address/address.constant";
export class OrderInput extends via((field) => ({
  title: field(String),
  tags: field([String]),
  address: field(Address).optional(),
})) {}
export class OrderObject extends via(OrderInput, (field) => ({
  readBy: field.secret([ID], { default: [] }).optional(),
  buyer: field(LightUser),
})) {}
`,
  "apps/shop/lib/__scalar/address/address.constant.ts": `export class Address extends via((field) => ({
  city: field(String),
  notes: field([String]),
})) {}
`,
  "libs/shared/lib/user/user.constant.ts": `export class UserInput extends via((field) => ({ roles: field([UserRole]) })) {}
export class UserObject extends via(UserInput, (field) => ({ name: field(String) })) {}
`,
};
const linesOf = async (texts: { [file: string]: string }) => {
  const all = new Map(Object.entries({ ...files, ...texts }));
  const sources = WorkspaceSourceFiles.ofTree("/workspace", all);
  const read = await Promise.all([...all.keys()].map((file) => sources.read(file)));
  return new ListEqualScanner(read)
    .scan(read)
    .map(({ warning: { file, line, message, fix } }) => `${file.split("/").at(-1)}:${line} ${message} | ${fix}`);
};
const filter = (query: string) => `export class OrderFilter extends from(cnst.Order, (filter) => ({
  query: { some: filter()${query} },
  sort: {},
})) {}
`;
const method = (body: string, given = "") => `export class OrderModel extends into(Order, OrderFilter, cnst.order) {
  async run(${given}) {
    ${body}
  }
}
`;
const matches = (asked: string, count: string) =>
  `is a list, and q.${asked} compares the whole of it with one value, which matches ${count}`;

describe("ListEqualScanner", () => {
  test("names a declared filter and a query of the model, with what to write", async () => {
    expect(
      await linesOf({ [document]: filter('.arg("tag", String).query((tag, q) => ({ tags: q.eq(tag) }))') }),
    ).toEqual([`order.document.ts:2 tags ${matches("eq(tag)", "no row")} | { tags: q.has(tag) }`]);
    const update = 'await this.Order.updateMany({ readBy: q.ne(userId), title: "x" }, { readBy: u.addToSet(userId) });';
    expect(await linesOf({ [document]: method(update, "userId: string") })).toEqual([
      `order.document.ts:3 readBy ${matches("ne(userId)", "every row")} | q.all({ … }, q.not({ readBy: q.has(userId) }))`,
    ]);
  });

  test("finds the model by the facade that is asked, in a service and over a lib's model", async () => {
    const asked = `export class OrderService extends serve(db.order, () => ({})) {
  async plain() {
    await this.orderModel.Order.find(q.all({ title: "x" }, q.any({ tags: { ne: "old" } }, { tags: "old" })));
    return await this.userModel.User.count({ roles: q.ne("admin"), tags: q.ne("x") });
  }
}
`;
    expect(await linesOf({ [service]: asked })).toEqual([
      `order.service.ts:3 tags ${matches('ne("old")', "every row")} | q.not({ tags: q.has("old") })`,
      `order.service.ts:4 roles ${matches('ne("admin")', "every row")} | q.all({ … }, q.not({ roles: q.has("admin") }))`,
    ]);
  });

  test("names a list inside a value object by its path", async () => {
    expect(await linesOf({ [document]: method('const where = { "address.notes": q.ne("x") };') })).toEqual([
      `order.document.ts:3 address.notes ${matches('ne("x")', "every row")} | q.not({ "address.notes": q.has("x") })`,
    ]);
  });

  interface Compared {
    what: string;
    value: string;
    given?: string;
    before?: string;
  }
  const comparedWith = async ({ value, given, before = "" }: Compared) =>
    await linesOf({ [document]: method(`${before}await this.Order.find({ tags: q.ne(${value}) });`, given) });

  test.each<Compared>([
    { what: "a text", value: "`t-$" + "{title}`", given: "title: string" },
    { what: "an id", value: "order.id", given: "order: Order" },
    { what: "one that may be missing", value: "tag", given: "tag: string | null = null" },
    { what: "a constant", value: "vip", before: 'const vip = "vip";\n    ' },
    { what: "either of two", value: 'isNew ? "new" : "old"', given: "isNew: boolean" },
  ])("takes $what for one value", async (compared) => {
    expect(await comparedWith(compared)).toHaveLength(1);
  });

  test.each<Compared>([
    { what: "a list", value: "tags", given: "tags: string[]" },
    { what: "a value of which the file does not say what it is", value: "readTag()" },
    { what: "a type from elsewhere", value: "tag", given: "tag: Tag" },
    { what: "a variable that is written again", value: "tag", before: 'let tag = "x";\n    tag = pick();\n    ' },
    { what: "one taken out of an object", value: "tag", given: "{ tag }: Picked" },
    { what: "no value", value: "null" },
    { what: "a whole list", value: '["a", "b"]' },
  ])("says nothing of $what", async (compared) => {
    expect(await comparedWith(compared)).toEqual([]);
  });

  test("says nothing of a field with one value, of another way to ask a list, or of an argument that is a list", async () => {
    const asked =
      'await this.Order.find({ title: q.ne("x"), "address.city": q.eq("x"), tags: q.has("x"), buyer: q.ne(id) });';
    expect(await linesOf({ [document]: method(asked, "id: string") })).toEqual([]);
    expect(
      await linesOf({ [document]: filter('.arg("tags", [String]).query((tags, q) => ({ tags: q.eq(tags) }))') }),
    ).toEqual([]);
    expect(await linesOf({ [document]: filter('.opt("at", Any).query((at, q) => ({ tags: q.eq(at) }))') })).toEqual([]);
  });
});
