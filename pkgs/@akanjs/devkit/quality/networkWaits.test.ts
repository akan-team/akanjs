import { describe, expect, test } from "bun:test";
import { attach, linesOf, run, storage } from "./lostWriteShapes.fixture";

const load = "    const order = await this.getOrder(orderId);";
const save = "    return await order.attach(urls).save();";
const replaceFiles = `  async replaceFiles(orderId: string, files: string[]) {
    return await this.changeOrder(orderId, (order) => order.attach(files));
  }`;
const uploadAll = (body: string) => `  async uploadAll(files: string[]) {\n${body}\n  }`;
const saying = async (body: string, more = "", injected = storage) =>
  await linesOf({ document: attach, injected, service: `${run(body)}\n${more}\n${replaceFiles}` });

describe("NetworkWaits", () => {
  test("names the call that a row is read before and saved after, with the order that loses nothing", async () => {
    expect(await saying(`${load}\n    const urls = await this.storageApi.download(order.url);\n${save}`)).toEqual([
      "order is read before this.storageApi.download() is waited for, so a change of files saved meanwhile is lost | the call first, then this.changeOrder(orderId, (order) => order.attach(urls)), which reads order again inside, with files checked in that function",
    ]);
  });

  test.each([
    ["fetch()", "const urls = await (await fetch(order.url)).json();"],
    ["one per item", "const urls = await Promise.all(order.keys.map((key) => this.storageApi.sign(key)));"],
    [
      "one in a callback of its own",
      "const urls = await Promise.all(order.keys.map(async (key) => {\n const { url } = await this.storageApi.sign(key);\n return url;\n}));",
    ],
    ["a stream", "const urls = [];\nfor await (const url of this.storageApi.stream(order.id)) urls.push(url);"],
    ["one of two values", "const urls = value ? await this.storageApi.sign(value) : [];"],
    ["a pause", "const urls = [order.id];\nawait Bun.sleep(1000);"],
  ])("counts %s", async (_, wait) => {
    expect(await saying(`${load}\n${wait}\n${save}`)).toHaveLength(1);
  });

  test.each([
    ["a call nothing waits for", "const urls = [order.id];\nvoid this.storageApi.purge(order.id);"],
    [
      "one after the commit",
      "const urls = [order.id];\nawait this.afterCommit(async () => await this.storageApi.purge(value));",
    ],
    [
      "one on a way out",
      "if (!value) {\n await this.storageApi.purge(value);\n return null;\n}\nconst urls = [order.id];",
    ],
    ["one that is answered", "if (!value) return await this.storageApi.purge(value);\nconst urls = [order.id];"],
    ["a read of the database", 'const urls = await this.listByStatus("open");'],
    ["one before a refresh", "const urls = await this.storageApi.download(value);\nawait order.refresh();"],
  ])("leaves out %s", async (_, wait) => {
    expect(await saying(`${load}\n${wait}\n${save}`)).toEqual([]);
  });

  test("tells an adapter of another machine from what akanjs keeps beside the database", async () => {
    const body = `${load}\n    const urls = await this.store.get(order.id);\n${save}`;
    for (const injected of ["store: plug(StorageAdaptorRole)", "store: plug(RedisApi)", "store: use<StoreClient>()"])
      expect(await saying(body, "", injected)).toHaveLength(1);
    for (const injected of ["store: plug(CacheAdaptorRole)", "store: plug(RateLimit)", "store: memory(Map)"])
      expect(await saying(body, "", injected)).toEqual([]);
  });

  test("follows a call into the method that waits, of the class or of another service", async () => {
    const body = `${load}\n    const urls = await this.uploadAll([value]);\n${save}`;
    const each =
      "if (!files.length) return [];\nreturn await Promise.all(files.map((file) => this.storageApi.upload(file)));";
    expect(await saying(body, uploadAll(each))).toEqual([expect.stringContaining("before this.uploadAll() is waited")]);
    const rarely = "if (files.length > 9) await this.storageApi.purge(files[0]);\nreturn files;";
    expect(await saying(body, uploadAll(rarely))).toEqual([]);

    const files = {
      "libs/shared/lib/file/file.service.ts": `export class FileService extends serve(db.file, ({ plug }) => ({ ${storage} })) {\n${uploadAll(each)}\n}\n`,
    };
    const service = run(`${load}\n    const urls = await this.fileService.uploadAll([value]);\n${save}`);
    expect(await linesOf({ document: attach, service: `${service}\n${replaceFiles}` }, files)).toHaveLength(1);
  });

  test("is quiet about a row that is read, or read again, after the call", async () => {
    const wait = "    const urls = await this.storageApi.download(value);";
    expect(await saying(`${wait}\n${load}\n${save}`)).toEqual([]);
    expect(
      await saying(`${load}\n${wait}
    const fresh = await this.getOrder(order.id);
    return await fresh.attach(urls).save();`),
    ).toEqual([]);
    expect(await saying(`${load}\n${wait}\n    await order.attach(urls).save({ refuseOverwrite: true });`)).toEqual([]);
  });
});
