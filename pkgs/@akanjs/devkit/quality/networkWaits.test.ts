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

  test("a call is no wait where only the save it is an argument of is awaited", async () => {
    const step = `  noteHead(head: string) {
    if (this.status !== "open") throw new Err("order.error.notOpen");
    this.status = "noted";
    return this.set({ head });
  }`;
    const service = run(`${load}\n    return await order.noteHead(this.packs.headOf(value)).save();`);
    expect(await linesOf({ document: step, injected: "packs: plug(BundledPacks)", service })).toEqual([
      "order.noteHead() checks status before it writes it, so of two at once one is lost | this.changeOrder(orderId, (order) => order.noteHead(this.packs.headOf(value)))",
    ]);
  });

  test.each([
    ["kept in a name", "const pending = this.storageApi.download(value);\nconst urls = await pending;"],
    [
      "kept in a list",
      "const all = [value].map((key) => this.storageApi.sign(key));\nconst urls = await Promise.all(all);",
    ],
    ["joined with others", "const [urls] = await Promise.all([this.storageApi.download(value), this.countAll()]);"],
    ["asked again when it fails", "const urls = await this.storageApi.download(value).catch(() => []);"],
    ["of a file the adapter opens", "const urls = await this.storageApi.file(value).json();"],
  ])("follows a promise that is %s", async (_, wait) => {
    expect(await saying(`${load}\n${wait}\n${save}`)).toHaveLength(1);
  });

  test("a promise made before the read is waited for where it is awaited", async () => {
    const pending = "const pending = this.storageApi.download(value);";
    expect(await saying(`${pending}\n${load}\nconst urls = await pending;\n${save}`)).toHaveLength(1);
    expect(await saying(`${pending}\nconst urls = await pending;\n${load}\n${save}`)).toEqual([]);
  });

  test.each([
    ["is kept in a name", "const urls = this.storageApi.listed(value);"],
    ["names what is waited for", "const urls = await this.idsOf(this.storageApi.nameOf(value));"],
    ["is asked for each of a list", "const urls = [value].map((key) => this.storageApi.nameOf(key));"],
    [
      "is a list whose items are read from the database",
      "const urls = await Promise.all(this.storageApi.names().map(async (name) => await this.idOf(name)));",
    ],
    ["is handed on by a method", "const urls = await this.idsOf(this.nameOf(value));"],
  ])("leaves out an answer that %s", async (_, wait) => {
    const more = "  nameOf(key: string) {\n return this.storageApi.nameOf(key);\n  }";
    expect(await saying(`${load}\n${wait}\n${save}`, more)).toEqual([]);
  });

  test("a promise given to a call that is awaited counts where the adapter's source shows it is one", async () => {
    const service = `${run(`${load}\nconst urls = await within(1000, this.storageApi.download(value));\n${save}`)}\n${replaceFiles}`;
    const adaptor = (method: string) => ({
      "libs/shared/srvkit/storageApi.ts": `export class StorageApi extends adapt("storageApi", () => ({})) {\n  ${method}\n}\n`,
    });
    const module = { document: attach, injected: "storageApi: plug(StorageApi)", service };
    expect(await linesOf(module, adaptor("async download(key: string) {\n return [key];\n }"))).toHaveLength(1);
    expect(
      await linesOf(module, adaptor("download(key: string): Promise<string[]> {\n return get(key);\n }")),
    ).toHaveLength(1);
    expect(await linesOf(module, adaptor("download(key: string) {\n return [key];\n }"))).toEqual([]);
    expect(await linesOf(module)).toEqual([]);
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

  test("reads each method once, however many ways through the others lead to it", async () => {
    const last = 24;
    const step = (idx: number, body: string) => `  async step${idx}(value: string) {\n${body}\n  }`;
    const next = (idx: number) =>
      [1, 2, 3].map((by) => `await this.step${Math.min(idx + by, last)}(value);`).join("\n");
    const steps = (end: string) =>
      [...Array.from({ length: last }, (_, idx) => step(idx, next(idx))), step(last, end)].join("\n");
    const body = `${load}\nconst urls = [order.id];\nawait this.step0(value);\n${save}`;
    expect(await saying(body, steps("return value;"))).toEqual([]);
    expect(await saying(body, steps("await this.storageApi.purge(value);"))).toHaveLength(1);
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
