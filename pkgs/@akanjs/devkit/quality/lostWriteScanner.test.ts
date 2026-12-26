import { describe, expect, test } from "bun:test";
import { LostWriteScanner } from "./lostWriteScanner";
import { WorkspaceSourceFiles } from "./workspaceSourceFiles";

const orderMethods = `  process() {
    if (this.status !== "active") throw new Err("order.error.notActive");
    this.status = "processing";
    return this;
  }
  cancel() {
    this.assertOpen();
    return this.set({ status: "cancelled" });
  }
  assertOpen() {
    if (!this.isOpen()) throw new Err("order.error.notOpen");
  }
  isOpen() {
    return this.status === "active";
  }
  addItem(item: string) {
    if (this.status !== "draft") throw new Err("order.error.placed");
    this.memo = item;
    return this;
  }
  rename(memo: string) {
    if (!memo.trim()) throw new Err("order.error.noMemo");
    this.memo = memo.trim();
    return this;
  }`;
const documentOf = (
  name: string,
  methods: string,
  libs = "",
) => `export class ${name}Filter extends from(cnst.${name}, (filter) => ({
  query: { byStatus: filter().arg("status", String).query((status) => ({ status })) },
  sort: {},
})${libs && `, ...${name.toLowerCase()}.filters`}) {}
export class ${name} extends by(cnst.${name}${libs && `, ...${name.toLowerCase()}.docs`}) {
${methods}
}
export class ${name}Model extends into(${name}, ${name}Filter, cnst.order, () => ({})) {}
`;
const serviceOf = (name: string, methods: string) =>
  `export class ${name}Service extends serve(db.${name.toLowerCase()}, () => ({})) {\n${methods}\n}\n`;

const found = async (texts: { [file: string]: string }) => {
  const files = WorkspaceSourceFiles.ofTree("/workspace", new Map(Object.entries(texts)));
  const read = await Promise.all(Object.keys(texts).map((file) => files.read(file)));
  return new LostWriteScanner(read).scan(read).map(({ warning }) => warning);
};
const inOrders = async (methods: string, document = orderMethods, others: { [file: string]: string } = {}) =>
  await found({
    "apps/shop/lib/order/order.document.ts": documentOf("Order", document),
    "apps/shop/lib/order/order.service.ts": serviceOf("Order", methods),
    ...others,
  });
const fixesOf = async (...given: Parameters<typeof inOrders>) =>
  (await inOrders(...given)).map(({ message, fix }) => `${message} | ${fix}`);
/** What a service method that runs `body` on one order is told. */
const saying = async (body: string, document?: string) =>
  await fixesOf(`  async run(orderId: string, count: number) {\n${body}\n  }`, document);
/** What `product.change(count)` is told when its body is `body`. */
const ofChange = async (body: string) =>
  await saying(
    `const order = await this.getOrder(orderId);\nreturn await order.change(count).save();`,
    `  change(count: number) {\n${body}\n    return this;\n  }`,
  );

describe("LostWriteScanner", () => {
  test("names a save after a method that checks the field it writes, with what to write instead", async () => {
    const [warning, ...rest] = await inOrders(`  async processOrder(orderId: string) {
    const order = await this.getOrder(orderId);
    return await order.process().save();
  }`);

    expect(rest).toEqual([]);
    expect(warning).toEqual({
      rule: "akan.save.lost-write",
      scope: "save",
      severity: "warning",
      file: "apps/shop/lib/order/order.service.ts",
      line: 4,
      message: "order.process() checks status before it writes it, so of two at once one is lost",
      locations: [{ file: "apps/shop/lib/order/order.document.ts", line: 6 }],
      fix: "this.changeOrder(orderId, (order) => order.process())",
    });
  });

  test("follows a check and a write into the methods of the document they stand in", async () => {
    expect(await saying("return await (await this.getOrder(orderId)).cancel().save();")).toEqual([
      "order.cancel() checks status before it writes it, so of two at once one is lost | this.changeOrder(orderId, (order) => order.cancel())",
    ]);
  });

  test("names a method that checks a field another method of the document writes, and none that only checks what it was given", async () => {
    expect(
      await saying(`const order = await this.loadOrder(orderId);
    await order.addItem("tea").save();
    await order.rename("tea").save();`),
    ).toEqual([
      'order.addItem() relies on status, which another save can change before this one | this.changeOrder(orderId, (order) => order.addItem("tea"))',
    ]);
    expect(await ofChange("if (!this.title) throw new Err();\nthis.status = 'open';")).toEqual([]);
  });

  test.each([
    ["a sum", "this.stock = this.stock + count;"],
    ["a compound assignment", "this.stock -= count;"],
    ["a count", "this.stock++;"],
    ["a list with one more", "this.stock = [...this.stock, count];"],
    ["a list changed in place", "this.stock.push(count);"],
    ["a list held by a name", "const rows = this.stock ?? [];\nrows.push(count);\nthis.stock = rows;"],
    ["a value kept in between", "const next = this.stock.filter((one) => one !== count);\nthis.stock = next;"],
    ["an entry of a list", "const row = this.stock.find((one) => one.id === count);\nrow.count = count;"],
    ["every entry of a list", "for (const row of this.stock) row.count = count;"],
    ["`set`", "this.set({ stock: { ...this.stock, count } });"],
    ["a key of an object", "this.stock.total += count;"],
  ])("names %s made from the field's old value", async (_, body) => {
    expect(await ofChange(body)).toEqual([
      "order.change() makes stock from its old value, so of two at once one is lost | this.changeOrder(orderId, (order) => order.change(count))",
    ]);
  });

  test.each([
    ["what it was given", "this.stock = count;\nthis.set({ memo: 'x', at: dayjs() });"],
    [
      "a value where there was none",
      "this.stock = this.stock ?? count;\nthis.at ??= dayjs();\nconst by = this.by ?? count;\nthis.by = by;",
    ],
    ["one of two values", "this.stock = count > 0 ? count : this.stock;"],
    ["a value made from another field", "this.total = this.stock * count;"],
    ["a key of an object", "this.stock.total = count;"],
    [
      "a value after asking whether it is there already",
      "if (this.stock === count) throw new Err();\nthis.stock = count;",
    ],
    ["a value unless there is no need", "if (this.status === 'read') return this;\nthis.status = 'read';"],
    [
      "a field while it reads the old one for another",
      "const before = this.stock;\nthis.stock = count;\nthis.was = before;",
    ],
  ])("is quiet about a method that assigns %s", async (_, body) => {
    expect(await ofChange(body)).toEqual([]);
  });

  test("names a value the service makes, or a field it checks, itself", async () => {
    expect(
      await saying(`const order = await this.getOrder(orderId);
    await order.set({ stock: order.stock + count }).save();
    order.stock += count;
    await order.save();`),
    ).toEqual([
      "order.set() makes stock from its old value, so of two at once one is lost | this.changeOrder(orderId, (order) => order.set({ stock: order.stock + count }))",
      "order.stock is made from its old value, so of two at once one is lost | this.changeOrder(orderId, (order) => order.set({ stock: … }))",
    ]);
    const checked =
      'run() checks order.status before it writes it, so of two at once one is lost | this.changeOrder(orderId, (order) => order.set({ status: "paid" })), with status checked in that function';
    for (const refusal of ["throw new Err()", "return null", "{ this.logger.info(orderId); return false; }"])
      expect(
        await saying(`const order = await this.getOrder(orderId);
    if (order.status !== "open") ${refusal};
    return await order.set({ status: "paid" }).save();`),
      ).toEqual([checked]);
    expect(
      await saying(`const order = await this.getOrder(orderId);
    if (order.status === "paid") return order;
    if (order.owner !== count) throw new Err();
    return await order.set({ status: "paid" }).save();`),
    ).toEqual([]);
  });

  describe("a check of the new value", () => {
    const setters = `  setTitle(title: string) {
    this.title = title;
    return this;
  }
  setImage(image: string) {
    return this.set({ image });
  }
  setInfo({ title, image: photo }: { title: string; image: string }) {
    this.title = title;
    this.image = photo;
    return this;
  }
  retitle(title: string) {
    if (this.title === title) throw new Err("order.error.sameTitle");
    return this.setTitle(title);
  }
  shorten(title: string) {
    this.setTitle(title);
    if (this.title.length > 9) throw new Err("order.error.longTitle");
    return this;
  }
  close(status: string) {
    if (this.status !== "active") throw new Err("order.error.notActive");
    this.status = status;
    return this;
  }`;
    const run = async (body: string) => {
      const service = `  async run(orderId: string, title: string, data: Input) {\n${body}\n  }`;
      return (await inOrders(service, setters)).map(({ message }) => message.replace(/, so of two.*/, ""));
    };
    const load = "const order = await this.getOrder(orderId);";

    test("is quiet about a check that comes after the write, in the service or in the document", async () => {
      for (const body of [
        `const order = (await this.getOrder(orderId)).setTitle(title);
    if (order.title.length > 9) throw new Err();
    return (await order.save()).title;`,
        `${load}\nif (title) order.setTitle(title);\nif (order.title.length > 9) throw new Err();\nawait order.save();`,
        `${load}\norder.title = title;\nif (!order.title) return null;\nawait order.save();`,
        `${load}\nawait order.shorten(title).save();`,
        `${load}\nawait order.set({ status: "active" }).close("closed").save();`,
      ])
        expect({ body, told: await run(body) }).toEqual({ body, told: [] });
      expect(await ofChange("this.rows = [];\nthis.rows.push(count);")).toEqual([]);
    });

    test("names one that comes before a write, or after a write that may not have run", async () => {
      const checked = "run() checks order.title before it writes it";
      expect(
        await run(`${load}\nif (order.title.length > 9) throw new Err();\nawait order.setTitle(title).save();`),
      ).toEqual([checked]);
      expect(
        await run(`${load}\nif (title) order.setTitle(title);
    if (order.title.length > 9) throw new Err();
    await order.setTitle("late").save();`),
      ).toEqual([checked]);
      expect(
        await run(`${load}\nconst { title: old } = order;\norder.setTitle(title);
    if (old.length > 9) throw new Err();
    await order.save();`),
      ).toEqual([checked]);
      expect(await ofChange("if (count) this.rows = [];\nthis.rows.push(count);")).toHaveLength(1);
      expect(await ofChange("this.rows.push(count);\nif (this.rows.length > 9) throw new Err();")).toEqual([
        expect.stringContaining("order.change() makes rows from its old value"),
      ]);
    });

    test("is quiet about a field compared with the value that is written into it", async () => {
      for (const body of [
        `if (title && title !== order.image && !(await this.fileService.isUploadedBy([title], orderId))) throw new Err();
    await order.setImage(title).save();`,
        `if (order.title === title) return null;\nawait order.setTitle(title).save();`,
        `if (order.title === data.title) throw new Err();\nawait order.set({ title: data.title }).save();`,
        `if (data.image === order.image) throw new Err();\nawait order.setInfo({ title, image: data.image }).save();`,
        `if (data.image === order.image) throw new Err();\nawait order.setInfo(data).save();`,
        "await order.retitle(title).save();",
      ])
        expect(await run(`${load}\n${body}`)).toEqual([]);
    });

    test("names one compared with another value than the one written, or with a state of its own", async () => {
      const checked = ["run() checks order.title before it writes it"];
      for (const condition of ["order.title === data.title", 'order.title === "sent"', "order.title.trim() === title"])
        expect(await run(`${load}\nif (${condition}) throw new Err();\nawait order.setTitle(title).save();`)).toEqual(
          checked,
        );
      expect(
        await run(`${load}\nif (order.title === title && order.title !== "") throw new Err();
    await order.setTitle(title).save();`),
      ).toEqual(checked);
      expect(
        await run(
          `${load}\nif (order.status === "closed") throw new Err();\nawait order.set({ status: "closed", title }).save();`,
        ),
      ).toEqual(["run() checks order.status before it writes it"]);
      expect(await run(`${load}\nawait order.close("closed").save();`)).toEqual([
        "order.close() checks status before it writes it",
      ]);
    });
  });

  test("reads a change and its save in statements of their own, and starts over after each save", async () => {
    expect(
      await saying(`const order = await this.getOrder(orderId);
    if (count) order.process();
    const same = order;
    await same.save();
    await order.set({ memo: "sent" }).save();`),
    ).toEqual([
      "order.process() checks status before it writes it, so of two at once one is lost | this.changeOrder(orderId, (order) => …)",
    ]);
  });

  test("names the documents of a list, by the name the loop gives them", async () => {
    const lost = (name: string) =>
      `${name}.process() checks status before it writes it, so of two at once one is lost | this.changeOrder(${name}.id, (${name}) => ${name}.process())`;
    expect(
      await saying(`const orders = await this.listByStatus("active");
    for (const one of orders) await one.process().save();
    await Promise.all(orders.map((each) => each.process().save()));
    const [first, second] = await Promise.all([this.findByStatus("active"), this.getOrder(orderId)]);
    await first.process().save();
    await second.process().save();`),
    ).toEqual([
      lost("one"),
      lost("each"),
      lost("first"),
      "second.process() checks status before it writes it, so of two at once one is lost | this.changeOrder(orderId, (second) => second.process())",
    ]);
  });

  test("is quiet where the save refuses, the document is new, or nothing says where it came from", async () => {
    expect(
      await fixesOf(`  async run(orderId: string, given: db.Order, options: DocumentSaveOptions) {
    const order = await this.getOrder(orderId);
    await order.process().save({ refuseOverwrite: true });
    await order.process().save({ refuseOverwrite: ["status"] });
    await order.process().save(options);
    await (await this.createOrder({})).process().save();
    await new this.Order({}).process().save();
    await given.process().save();
    await (await this.getOpenOrder(orderId)).process().save();
    let later = await this.getOrder(orderId);
    later = given;
    await later.process().save();
    await order.unheardOf().process().save();
  }
  async getOpenOrder(orderId: string) {
    return await this.orderModel.lockOpen(orderId);
  }
  async change(orderId: string) {
    return await this.changeOrder(orderId, (order) => order.process());
  }`),
    ).toEqual([]);
  });

  test("offers the refusal where change<Model> cannot stand in", async () => {
    expect(await saying("await (await this.getOrder(orderId)).process().save({ touch: false });")).toEqual([
      "order.process() checks status before it writes it, so of two at once one is lost | save({ touch: false, refuseOverwrite: true })",
    ]);
    expect(
      await saying(
        "const order = await this.getOrder(orderId);\nawait order.sign();\nawait order.save();",
        "  async sign() {\n    this.count += 1;\n    this.by = await signer();\n  }",
      ),
    ).toEqual([
      "order.sign() makes count from its old value, so of two at once one is lost | save({ refuseOverwrite: true })",
    ]);
    const [inModel] = await found({
      "apps/shop/lib/order/order.document.ts": documentOf("Order", orderMethods).replace(
        "() => ({})) {}\n",
        "() => ({})) {\n  async process(id: string) {\n    return await (await this.Order.pickById(id)).process().save();\n  }\n}\n",
      ),
    });
    expect(inModel).toMatchObject({
      file: "apps/shop/lib/order/order.document.ts",
      fix: "save({ refuseOverwrite: true })",
    });
  });

  describe("under a lock", () => {
    const process = "return await (await this.getOrder(orderId)).process().save();";
    const outside =
      "const order = await this.getOrder(orderId);\nreturn await this.transaction(async () => await order.process().save());";
    const cluster = { "apps/shop/akan.config.ts": 'export default { database: { modes: ["single", "cluster"] } };' };
    const single = { "apps/shop/akan.config.ts": 'export default { database: { modes: ["single"] } };' };
    const run = (body: string) => `  async run(orderId: string) {\n${body}\n  }`;

    test("is quiet about a document read inside a callback that may hold one, and not about one read before it", async () => {
      for (const body of [
        `return await this.orderModel.holdOrder(orderId, async () => { ${process} });`,
        `const work = async () => { ${process} };\nreturn await this.queue.add(work);`,
        `await this.orderModel.lockOrder(orderId);\n${process}`,
        `return await this.transaction(async () => { ${process} });`,
      ])
        expect(await inOrders(run(body), orderMethods, single)).toEqual([]);
      expect(await inOrders(run(outside))).toHaveLength(1);
      expect(await inOrders(run(`void (async () => { ${process} })();`))).toHaveLength(1);
    });

    test("a transaction locks nothing it only read on Postgres, and the row once it wrote it", async () => {
      const inTransaction = `return await this.transaction(async () => { ${process} });`;
      expect(await inOrders(run(inTransaction), orderMethods, cluster)).toHaveLength(1);
      const writtenBefore = `return await this.transaction(async () => {
    await this.updateOrder(orderId, {});
    ${process}
  });`;
      expect(await inOrders(run(writtenBefore), orderMethods, cluster)).toEqual([]);
    });

    test("a method is held where every call of it is, in its own class or in another", async () => {
      const move = `  async move(orderId: string) {\n${process}\n  }`;
      const held = "  async run(orderId: string) {\n    await this.transaction(() => this.move(orderId));\n  }";
      const cart = (body: string) => ({ "apps/shop/lib/_cart/cart.service.ts": serviceOf("Cart", run(body)) });
      const call = "await this.orderService.move(orderId);";
      expect(await inOrders(`${move}\n${held}`)).toEqual([]);
      expect(await inOrders(move, orderMethods, cart(`await this.transaction(async () => { ${call} });`))).toEqual([]);
      expect(await inOrders(`${move}\n${held}`, orderMethods, cart(call))).toHaveLength(1);
    });
  });

  test("reads the methods a library gives a model, and calls the model's own service from another", async () => {
    const lib = "  addRole(role: string) {\n    this.roles = [...this.roles, role];\n    return this;\n  }";
    const save =
      "  async grant(userId: string) {\n    await (await this.userService.getUser(userId)).addRole('a').save();\n  }";
    const texts = {
      "libs/shared/lib/user/user.document.ts": documentOf("User", lib),
      "apps/shop/lib/_desk/desk.service.ts": serviceOf("Desk", save),
    };
    const own = "apps/shop/lib/user/user.document.ts";
    const lost = ["this.userService.changeUser(userId, (user) => user.addRole('a'))"];
    const fixes = async (more: { [file: string]: string } = {}) =>
      (await found({ ...texts, ...more })).map(({ fix }) => fix);
    expect(await fixes()).toEqual(lost);
    expect(await fixes({ [own]: documentOf("User", "", "libs") })).toEqual(lost);
    expect(await fixes({ [own]: documentOf("User", "  addRole() {\n    return this;\n  }") })).toEqual([]);
  });
});
