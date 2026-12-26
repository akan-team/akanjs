import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { capitalize } from "akanjs/common";
import { TestFolders, writeText } from "../test/testHelpers";
import { VerifyLostWrites } from "./verifyLostWrites";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => TestFolders.remove(root)));
});

const document = "apps/shop/lib/order/order.document.ts";
const service = "apps/shop/lib/order/order.service.ts";
const documentOf = (process: string, name = "Order") => `export class ${name} extends by(cnst.${name}) {
  process() {
    ${process}
    return this;
  }
}
`;
const serviceOf = (logged: string, name = "Order") => `export class ${name}Service extends serve(db.one, () => ({})) {
  async process(id: string) {
    const one = await this.get${name}(id);
    return await one.process().save();
  }
  async log(id: string) {
    this.logger.info(${logged});
  }
}
`;
const checks = 'if (this.status !== "active") throw new Err("order.error.notActive");\n    this.status = "processing";';

const repo = async (process: string) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "akan-lost-writes-"));
  roots.push(root);
  const git = (...args: string[]) => {
    const identity = ["-c", "user.email=dev@example.com", "-c", "user.name=dev", "-c", "commit.gpgsign=false"];
    expect(Bun.spawnSync(["git", ...identity, ...args], { cwd: root }).exitCode).toBe(0);
  };
  const write = async (file: string, text: string) => await writeText(path.join(root, file), text);
  await write(document, documentOf(process));
  await write(service, serviceOf("id"));
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-q", "--no-verify", "-m", "release");
  const lines = async (...files: string[]) =>
    (await VerifyLostWrites.found(root, "apps/shop", files)).map(
      ({ file, line, severity, code, message, fix }) => `${file}:${line} ${severity} ${code} ${message} | ${fix}`,
    );
  return { write, lines };
};

describe("VerifyLostWrites", () => {
  const lost = `${service}:4 warning akan.save.lost-write one.process() checks status before it writes it, so of two at once one is lost | this.changeOrder(id, (one) => one.process())`;

  test("leaves the saves an app came with alone, until one of their methods changes", async () => {
    const { write, lines } = await repo(checks);
    expect(await lines()).toEqual([]);
    await write(service, serviceOf("id.trim()"));
    expect(await lines(service)).toEqual([]);
    await write(service, serviceOf("id").replace("return await", "await"));
    expect(await lines(service)).toEqual([lost]);
  });

  test("names the save of another service of the app where only the document's method changed", async () => {
    const { write, lines } = await repo('this.status = "processing";');
    await write(document, documentOf(checks));
    for (const field of ["orderService", "orderModel"]) {
      const desk = `apps/shop/lib/_${field}Desk/${field}Desk.service.ts`;
      const load = field === "orderService" ? "this.orderService.getOrder(id)" : "this.orderModel.getOrder(id)";
      await write(desk, serviceOf("id", capitalize(`${field}Desk`)).replace(/this\.get\w+\(id\)/, load));
    }
    expect((await lines(document)).map((line) => line.split(" ")[0]).sort()).toEqual([
      "apps/shop/lib/_orderModelDesk/orderModelDesk.service.ts:4",
      "apps/shop/lib/_orderServiceDesk/orderServiceDesk.service.ts:4",
      `${service}:4`,
    ]);
  });

  test("names the save where only the document's method changed, and one in a file git does not know yet", async () => {
    const { write, lines } = await repo('this.status = "processing";');
    await write(document, documentOf(checks));
    expect(await lines(document)).toEqual([lost]);
    const [bill, bills] = [document, service].map((file) => file.replaceAll("order", "bill")) as [string, string];
    await write(bill, documentOf(checks, "Bill"));
    await write(bills, serviceOf("id", "Bill"));
    expect(await lines(bill, bills)).toEqual([lost.replaceAll("order", "bill").replace("Order", "Bill")]);
  });
});
