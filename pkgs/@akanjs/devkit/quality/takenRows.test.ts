import { describe, expect, test } from "bun:test";
import { finish, linesOf, run, storage } from "./lostWriteShapes.fixture";

const work = `    const order = await this.getOrder(orderId);
    return await order.finish(await this.storageApi.upload(order.files)).save();`;
const start = `  start() {
    if (this.status !== "queued") throw new Err("order.error.started");
    this.status = "running";
    return this;
  }`;
const take = (update: string, more = "return !!modifiedCount;") => `  async take(id: string) {
    const { modifiedCount } = await ${update};
    ${more}
  }`;
const queued = 'this.orderModel.Order.updateOne({ id, status: "queued" }, { status: "running" })';
const saying = async (body: string, service = "") =>
  await linesOf({ document: `${start}\n${finish}`, injected: storage, service: `${run(body)}\n${service}` });

describe("TakenRows", () => {
  test("is quiet about a row its method took before it read it", async () => {
    expect(await saying(`    if (!(await this.take(orderId))) return null;\n${work}`, take(queued))).toEqual([]);
    expect(await saying(`    if (await this.take(orderId)) {\n${work}\n    }`, take(queued))).toEqual([]);
    const refusing = take(queued, 'if (!modifiedCount) throw new Err("order.error.started");');
    expect(await saying(`    await this.take(orderId);\n${work}`, refusing)).toEqual([]);
    expect(
      await saying(`    const order = await this.getOrder(orderId);
    await order.start().save({ refuseOverwrite: true });
    return await order.finish(await this.storageApi.upload(order.files)).save();`),
    ).toEqual([]);
  });

  test("is quiet about a method that is called for taken rows alone", async () => {
    const render = `  async render(orderId: string) {\n${work}\n  }`;
    const taking = `    if (!(await this.take(orderId))) return null;\n    return await this.render(orderId);`;
    expect(await saying(taking, `${take(queued)}\n${render}`)).toEqual([]);
    expect(await saying("    return await this.render(orderId);", `${take(queued)}\n${render}`)).toHaveLength(1);
  });

  test.each([
    ["goes on without asking", `    await this.take(orderId);\n${work}`, take(queued)],
    [
      "names no old value",
      `    if (!(await this.take(orderId))) return null;\n${work}`,
      take('this.orderModel.Order.updateOne({ id }, { status: "running" })'),
    ],
    [
      "takes a row of another model",
      `    if (!(await this.take(orderId))) return null;\n${work}`,
      take(queued.replaceAll("order", "job").replaceAll("Order", "Job")),
    ],
  ])("names the save where the update %s", async (_, body, service) => {
    expect(await saying(body, service)).toEqual([
      "order.finish() checks status before it writes it, and order is read before this.storageApi.upload() is waited for, so a change saved meanwhile is lost | the call first, then this.changeOrder(orderId, (order) => order.finish(…)), which reads order again inside",
    ]);
  });
});
