import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { type DatabaseAdaptor, type Service, SqlDocumentStore } from "akanjs/service";
import { liveReadHeader } from "../../common/websocketContract";
import { RowAnswer } from "../../signal/rowAnswer";
import { liveServiceOf, TestServer } from "../../test/testServer";
import { AkanLib } from "../akanLib";
import { AkanOption } from "../akanOption";
import { ReadsAnswer, rowItemModuleOf, rowItemOf, RowItemService } from "./rowAnswer.fixture";

//? Boot assigns the default `__list` onto the prototype, so an override lives on the instance.
class OwnList extends RowItemService {
  override async onInit() {
    const { __list } = this;
    this.__list = async (...args) => (await __list.apply(this, args)).slice(0, 1);
  }
}
class OwnModelList extends RowItemService {
  override async onInit() {
    const model = (this as unknown as { __databaseModel: RowItemService }).__databaseModel;
    const { __list } = model;
    model.__list = async (...args) => (await __list.apply(model, args)).slice(0, 1);
  }
}

const serverOf = (name: string, port: number, Service = RowItemService) =>
  new TestServer(
    { repoName: "akan", serveDomain: "example.com", appName: name, environment: "testing", operationMode: "local" },
    new AkanLib(name, { databases: [rowItemModuleOf(Service)], services: [], scalars: [], option: new AkanOption() }),
    { port },
  );
//? Under `TestPort`'s, and under the ports from 32768 that Linux hands to outgoing connections.
const port = 10_000 + (process.pid % 7_000) * 2;
const server = serverOf("testRowAnswer", port);
const find = spyOn(SqlDocumentStore.prototype, "find");
const listOf = async (key: string, at = port) => {
  find.mockClear();
  const response = await fetch(`http://127.0.0.1:${at}/api/rowItem/${key}`);
  return { status: response.status, type: response.headers.get("content-type"), text: await response.text() };
};
const fill = async (target: TestServer) => {
  const service = liveServiceOf<Service & { __create(data: unknown): Promise<unknown> }>(target, "rowItem");
  for (let idx = 0; idx < 5; idx++) await service.__create(rowItemOf(idx));
};

beforeAll(async () => {
  await server.init();
  await fill(server);
});
afterAll(async () => {
  find.mockRestore();
  await server.terminate();
});

describe("a slice list over HTTP", () => {
  test("is answered without a document, with the response its documents give", async () => {
    for (const key of [
      "rowItemListInPublic?skip=0&limit=3",
      "rowItemListInPublic?skip=1&limit=3&sort=oldest",
      "rowItemListInPublic?status=none",
    ]) {
      const rows = await listOf(key);
      expect(find).not.toHaveBeenCalled();
      expect(rows.text).not.toContain("TOP-SECRET");
      const off = spyOn(RowAnswer, "execOf").mockReturnValue(null);
      const documents = await listOf(key);
      expect(find).toHaveBeenCalledTimes(1);
      expect(rows).toEqual(documents);
      off.mockRestore();
    }
  });

  test("of a live slice carries the cursor its page subscribes with, from rows and from documents alike", async () => {
    const readOf = async () => {
      find.mockClear();
      const response = await fetch(`http://127.0.0.1:${port}/api/rowItem/rowItemListInLive`);
      return { cursor: response.headers.get(liveReadHeader), text: await response.text() };
    };
    const rows = await readOf();
    expect(find).not.toHaveBeenCalled();
    const off = spyOn(RowAnswer, "execOf").mockReturnValue(null);
    const documents = await readOf();
    off.mockRestore();
    expect(find).toHaveBeenCalledTimes(1);
    expect(rows.text).toBe(documents.text);
    expect([rows.cursor, documents.cursor]).toEqual([expect.any(String), expect.any(String)]);
  });

  test("answers from documents a page holding a row it cannot write", async () => {
    const service = liveServiceOf<Service & { __databaseModel: { __database: DatabaseAdaptor } }>(server, "rowItem");
    const client = service.__databaseModel.__database.getConnection();
    const legacy = { ...rowItemOf(9), status: "legacy", publishedAt: "2024-01-02T03:04:05.000Z" };
    await client.execute(
      `INSERT INTO "rowItem" ("id","createdAt","updatedAt","_doc") VALUES ('${"a".repeat(24)}', 1, 1, '${JSON.stringify(legacy)}')`,
    );
    const { status, text } = await listOf("rowItemListInPublic?status=legacy");
    expect(find).toHaveBeenCalledTimes(1);
    expect(status).toBe(200);
    expect(text).toContain('"publishedAt":"2024-01-02T03:04:05.000Z"');
    expect(text).not.toContain("TOP-SECRET");
  });

  test("refuses an unknown sort as the documents do", async () => {
    const rows = await listOf("rowItemListInPublic?sort=nope");
    expect(rows.status).toBe(400);
    const off = spyOn(RowAnswer, "execOf").mockReturnValue(null);
    const documents = await listOf("rowItemListInPublic?sort=nope");
    off.mockRestore();
    const messageOf = ({ text }: { text: string }) => (JSON.parse(text) as { error: string }).error;
    expect([documents.status, messageOf(documents)]).toEqual([400, messageOf(rows)]);
  });

  test("hands documents to a middleware that has not declared it leaves the answer unread", async () => {
    ReadsAnswer.seen = [];
    const { text } = await listOf("rowItemListInRead");
    expect(find).toHaveBeenCalledTimes(1);
    expect(JSON.parse(text)).toHaveLength(5);
    expect((ReadsAnswer.seen[0] as { title: string }[]).map(({ title }) => title)).toContain("Item number 0");
  });

  test("reads documents for an endpoint that caches its answer", async () => {
    const { text } = await listOf("rowItemListInCache");
    expect(find).toHaveBeenCalledTimes(1);
    expect((await listOf("rowItemListInCache")).text).toBe(text);
  });

  test.each([
    ["service", OwnList],
    ["model", OwnModelList],
  ])("runs a %s's own __list", async (_owner, Service) => {
    const own = serverOf("testRowAnswerOwn", port + 1, Service);
    await own.init();
    try {
      await fill(own);
      const { text } = await listOf("rowItemListInPublic", port + 1);
      expect(find).toHaveBeenCalledTimes(1);
      expect(JSON.parse(text)).toHaveLength(1);
    } finally {
      await own.terminate();
    }
  });
});
