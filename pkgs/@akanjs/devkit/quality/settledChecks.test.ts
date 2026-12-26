import { describe, expect, test } from "bun:test";
import { changeOne, close, linesOf, publish, run, withdraw } from "./lostWriteShapes.fixture";

const step = (name: string, ...lines: string[]) => `  ${name} {\n${lines.join("\n")}\n    return this;\n  }`;
const refuse = (condition: string) => `    if (${condition}) throw new Err("order.error.refused");`;

describe("SettledChecks", () => {
  test.each([
    ["a step that fills it with what it is given", step("signAt(at: Dayjs)", "this.signedAt = at;"), ""],
    [
      "a query of the rows without it",
      "",
      "  async waiting() {\n return await this.orderModel.Order.find({ signedAt: null });\n }",
    ],
    [
      "an update of another model",
      "",
      "  async leave(id: string) {\n await this.userModel.User.updateOne({ id }, { signedAt: undefined });\n }",
    ],
    [
      "a set of the fields its type names",
      "",
      "  async edit(id: string, data: { signedAt: Dayjs }) {\n await this.changeOrder(id, (order) => order.set(data));\n }",
    ],
  ])("a filled field stays filled beside %s", async (_, document, service) => {
    expect(
      await linesOf({ document: `${publish}\n${document}`, service: `${changeOne("publish()")}\n${service}` }),
    ).toEqual([]);
  });

  test.each([
    ["a step that may be given nothing", step("signAt(at: Dayjs | null)", "this.signedAt = at;"), ""],
    [
      "an update that takes it away",
      "",
      "  async reset(id: string) {\n await this.orderModel.Order.updateOne({ id }, ({ unset }) => ({ signedAt: unset() }));\n }",
    ],
    [
      "a set of fields the source does not name",
      "",
      "  async edit(id: string, data: Partial<db.Order>) {\n await this.changeOrder(id, (order) => order.set(data));\n }",
    ],
  ])("a filled field may be emptied by %s", async (_, document, service) => {
    expect(
      await linesOf({ document: `${publish}\n${document}`, service: `${changeOne("publish()")}\n${service}` }),
    ).toEqual([
      "order.publish() relies on signedAt, which another save can change before this one | this.changeOrder(orderId, (order) => order.publish())",
    ]);
  });

  test.each([
    [
      "asked by a method of its own",
      `${step("close()", refuse("this.isClosed()"), 'this.status = "closed";')}\n  isClosed() {\n    return this.status === "closed";\n  }`,
    ],
    ["told by its time", step("close()", refuse("this.closedAt"), "this.closedAt = dayjs();")],
    [
      "given a name",
      step("close()", 'const isClosed = this.status === "closed";', refuse("isClosed"), 'this.status = "closed";'),
    ],
  ])("two at once leave the same row where an end is %s", async (_, document) => {
    expect(await linesOf({ document, service: changeOne("close()") })).toEqual([]);
  });

  test.each([
    [
      "another step ends it with another reason",
      `${step("close()", refuse('this.status === "closed"'), 'this.status = "closed";', 'this.reason = "user";')}
${step("expire()", 'this.status = "closed";', 'this.reason = "expired";')}`,
    ],
    [
      "it refuses a status another step gives",
      `${step("close()", refuse('["closed", "cancelled"].includes(this.status)'), 'this.status = "closed";')}
${step("cancel()", 'this.status = "cancelled";')}`,
    ],
  ])("an end is named where %s", async (_, document) => {
    expect(await linesOf({ document, service: changeOne("close()") })).toHaveLength(1);
  });

  test("an end is named where the caller of the method, or a listener of the save, goes on", async () => {
    const service = changeOne("close()");
    const desk = (body: string) => ({
      "apps/shop/lib/_desk/desk.service.ts": `export class DeskService extends serve("desk", () => ({})) {\n${run(body)}\n}\n`,
    });
    const ended = "await this.orderService.run(orderId);";
    expect(await linesOf({ document: close, service }, desk(ended))).toEqual([]);
    expect(
      await linesOf({ document: close, service }, desk(`${ended}\nawait this.pointService.refund(value);`)),
    ).toHaveLength(1);
    const listening = `${service}\n  onInit() {\n    this.listenPost("update", async (order) => await this.pointService.refund(order.owner));\n  }`;
    expect(await linesOf({ document: close, service: listening })).toHaveLength(1);
  });

  const asking = async (body: string, document = withdraw, service = "") =>
    await linesOf({
      document,
      service: `${run(`    const order = await this.getOrder(orderId);\n${body}`)}\n${service}`,
    });
  const refund = "await this.pointService.refund(order.owner);";

  test("work that a save's own value lets happen once is named, with a transaction around both", async () => {
    expect(
      await asking(
        `const before = order.status;\nawait order.withdraw().save();\nif (before !== "cancelled") ${refund}`,
      ),
    ).toEqual([
      "run() asks order.status whether to do more, then writes it, so two at once both do it | this.transaction(async () => …) around the read, the check and the save, and a network call only after it",
    ]);
    expect(
      await asking(`if (order.status !== "cancelled") {\n${refund}\nawait order.withdraw().save();\n}`),
    ).toHaveLength(1);
    expect(
      await asking(`if (order.status !== "cancelled" || value) ${refund}\nawait order.withdraw().save();`),
    ).toHaveLength(1);
    expect(await asking(`if (!order.toldAt) ${refund}\nawait order.set({ toldAt: dayjs() }).save();`)).toHaveLength(1);
  });

  test.each([
    ["the save does not end it", `if (order.status !== "open") ${refund}\nawait order.withdraw().save();`],
    ["it asks after the save", `await order.withdraw().save();\nif (order.status !== "cancelled") ${refund}`],
    [
      "it only reads or logs",
      'if (order.status !== "cancelled") this.logger.info(value);\nawait order.withdraw().save();',
    ],
  ])("work beside a save is left alone where %s", async (_, body) => {
    expect(await asking(body)).toEqual([]);
  });

  test("work beside a save is left alone inside a transaction", async () => {
    const service = run(`    await this.transaction(async () => {
      const order = await this.getOrder(orderId);
      if (order.status !== "cancelled") ${refund}
      await order.withdraw().save();
    });`);
    expect(await linesOf({ document: withdraw, service })).toEqual([]);
  });

  test("a check whether the new value differs is read by its id and as a time", async () => {
    const set = (parameter: string, check: string, value: string) => `  async move(orderId: string, ${parameter}) {
    const order = await this.getOrder(orderId);
    if (${check}) throw new Err("order.error.refused");
    return await order.set({ ${value} }).save();
  }`;
    const byId = set("image: cnst.File", "order.image?.id !== image.id && !(await this.canUse(image.id))", "image");
    expect(await linesOf({ service: byId })).toEqual([]);
    expect(await linesOf({ service: set("at: Dayjs", "order.at.isSame(at)", "at") })).toEqual([]);
    expect(await linesOf({ service: set("at: Dayjs, until: Dayjs", "order.at.isSame(until)", "at") })).toHaveLength(1);
  });

  const mayUse = async (written: string, given = "value", asked = "order.image") =>
    await linesOf({
      injected: "files: plug(FileApi)",
      document: `  setImage(image: string | null) {\n    ${written}\n    return this;\n  }`,
      service: `  async run(orderId: string, value: string | null) {
    const order = await this.getOrder(orderId);
    if (value && value !== ${asked} && !(await this.files.isUploadedBy([value]))) throw new Err("order.error.image");
    await order.setImage(${given}).save();
  }`,
    });

  test("a check whether the caller may use a value is left alone where a step writes that value", async () => {
    expect(await mayUse("this.set({ image });")).toEqual([]);
    expect(await mayUse("this.set({ image: image ?? undefined });")).toEqual([]);
    expect(await mayUse("this.image = image || null;")).toEqual([]);
    expect(await mayUse("this.set({ image });", "value ?? undefined")).toEqual([]);
    expect(await mayUse("this.set({ image });", "value", "order.image?.id")).toEqual([]);
  });

  test("and is named where the step writes another", async () => {
    expect(await mayUse('this.set({ image: image ?? "none" });')).toHaveLength(1);
    expect(await mayUse('this.set({ image: image + ".png" });')).toHaveLength(1);
    expect(await mayUse("this.set({ image });", "orderId")).toHaveLength(1);
  });
});
