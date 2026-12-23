import { ID, Int } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import {
  by,
  type DatabaseCls,
  DatabaseRegistry,
  documentQueryHelper as q,
  DocumentSchema,
  from,
  into,
} from "akanjs/document";
import { ConformanceEnv, type SqlDriver } from "../../../test/conformance";
import { SqlDocumentStore } from "./SqlDocumentStore";

class BenchPostInput extends via((f) => ({
  org: f(ID),
  room: f(ID),
  status: f(String),
  bytes: f(Int, { default: 0 }),
  text: f(String),
})) {}
class BenchPostObject extends via(BenchPostInput, () => ({})) {}
class BenchPostLight extends via(BenchPostObject, ["org", "room"] as const, () => ({})) {}
class BenchPostFull extends via(BenchPostObject, BenchPostLight, () => ({})) {}
class BenchPostInsight extends via(BenchPostFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
const constant = ConstantRegistry.buildModel(
  "benchPost",
  BenchPostInput,
  BenchPostObject,
  BenchPostFull,
  BenchPostLight,
  BenchPostInsight,
  { BenchPostInput, BenchPostObject, BenchPostFull, BenchPostLight, BenchPostInsight },
);
class BenchPostFilter extends from(BenchPostFull, () => ({ query: {}, sort: {} })) {}
class BenchPostDoc extends by(BenchPostFull) {}
class BenchPostModel extends into(BenchPostDoc, BenchPostFilter, constant, () => ({})) {}
const database = DatabaseRegistry.buildModel(
  "benchPost",
  BenchPostInput as unknown as DatabaseCls<InstanceType<typeof BenchPostInput>>,
  BenchPostDoc,
  BenchPostModel,
  BenchPostObject,
  BenchPostInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  BenchPostFilter,
);

const tenants = 301;
const roomsPerTenant = 40;
const idOf = (kind: number, idx: number) => `${kind}${idx.toString(16).padStart(23, "0")}`;
const roomsOf = (tenant: number) =>
  Array.from({ length: roomsPerTenant }, (_, idx) => idOf(2, tenant * roomsPerTenant + idx));
const start = Date.UTC(2026, 0, 1);

let seed = 7;
const random = () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
};
const median = (times: number[]) => times.sort((a, b) => a - b)[Math.floor(times.length / 2)];

const fill = async (driver: SqlDriver, rows: number) => {
  for (let at = 0; at < rows; at += 1000)
    await driver.database.transaction(async () => {
      const batch = Array.from({ length: Math.min(1000, rows - at) }, (_, offset) => {
        const tenant = Math.floor(Math.exp(random() * Math.log(tenants + 1))) - 1;
        const doc = {
          org: idOf(1, tenant),
          room: roomsOf(tenant)[Math.floor(random() * random() * roomsPerTenant)],
          status: ["open", "done", "held"][Math.floor(random() * 3)],
          bytes: Math.floor(random() * 5000),
          text: "a line of a room ".repeat(12),
        };
        const createdAt = start + Math.floor(((at + offset) / rows) * 90 * 86_400_000);
        return [idOf(3, at + offset), createdAt, createdAt, JSON.stringify(doc)];
      });
      const value = `(?, ?, ?, ${driver.dialect.docValuePlaceholder()})`;
      await driver.database
        .getConnection()
        .execute(
          `INSERT INTO "benchPost" ("id", "createdAt", "updatedAt", "_doc") VALUES ${batch.map(() => value).join(", ")}`,
          batch.flat(),
        );
    });
  await driver.database.getConnection().execute(driver.kind === "postgres" ? "VACUUM ANALYZE" : "ANALYZE");
};

const tally = (keys: string[]) => {
  const counts = new Map<string, number>();
  for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1);
  return [...counts].sort(([a], [b]) => (a < b ? -1 : 1));
};

/** `bun service/predefinedAdaptor/sql/groupedQuery.bench.ts [rows]`; Postgres too where AKAN_TEST_POSTGRES_URL is set. */
const rows = Number(process.argv[2] ?? 100_000);
for (const kind of ConformanceEnv.sqlDrivers("grouped rows")) {
  const driver = await ConformanceEnv.openSqlDriver(kind);
  const schema = new DocumentSchema()
    .index({ removedAt: 1, org: 1, createdAt: -1 })
    .index({ removedAt: 1, room: 1, createdAt: -1 })
    .index({ removedAt: 1, org: 1, room: 1, createdAt: -1 });
  const store = new SqlDocumentStore(driver.database, constant, database, schema, driver.dialect);
  await store.ensure();
  await fill(driver, rows);
  console.info(`${kind}: ${rows} posts of ${tenants} tenants, ${roomsPerTenant} rooms each`);
  for (const [size, tenant] of [
    ["largest", 0],
    ["middle", 30],
    ["small", 299],
  ] as const) {
    const org = idOf(1, tenant);
    const rooms = roomsOf(tenant);
    const cases: [string, () => Promise<unknown>][] = [
      ["per room, read and counted", async () => tally((await store.find({ org })).map(({ room }) => room))],
      [
        "per room, a count each",
        async () => {
          const counts = await Promise.all(
            rooms.map(async (room) => [room, await store.count({ org, room })] as [string, number]),
          );
          return counts.filter(([, count]) => count);
        },
      ],
      [
        "per room, group",
        async () => (await store.group({ org }, { by: ["room"] })).map(({ key, count }) => [key.room, count]),
      ],
      [
        "per day, read and counted",
        async () =>
          tally((await store.find({ org })).map(({ createdAt }) => createdAt.toDate().toISOString().slice(0, 10))),
      ],
      [
        "per day, group",
        async () => (await store.group({ org }, { day: { of: "createdAt" } })).map(({ day, count }) => [day, count]),
      ],
      ["per status, read and counted", async () => tally((await store.find({ org })).map(({ status }) => status))],
      [
        "per status, group",
        async () => (await store.group({ org }, { by: ["status"] })).map(({ key, count }) => [key.status, count]),
      ],
      [
        "newest per room, a findOne each",
        async () => {
          const found = await Promise.all(
            rooms.map(async (room) => await store.findOne({ org, room }, { sort: { createdAt: -1 } })),
          );
          return found.flatMap((doc) => (doc ? [doc.id] : [])).sort();
        },
      ],
      [
        "newest per room, latestPer of a list",
        async () =>
          (await store.latestPer({ org, room: q.oneOf(rooms) }, { by: "room" }))
            .map(({ id }: { id: string }) => id)
            .sort(),
      ],
      [
        "newest per room, latestPer",
        async () => (await store.latestPer({ org }, { by: "room" })).map(({ id }: { id: string }) => id).sort(),
      ],
    ];
    const count = await store.count({ org });
    for (const [name, read] of cases) {
      const times: number[] = [];
      let answer: unknown;
      for (let run = 0; run < 7; run++) {
        // A count is kept until something is written, so a write goes before each.
        await store.updateOneByQuery({ id: idOf(3, run) }, { text: `written ${run}` });
        const readAt = performance.now();
        answer = await read();
        times.push(performance.now() - readAt);
      }
      console.info(
        `${`${size} (${count}) ${name}`.padEnd(58)}${median(times).toFixed(2).padStart(9)} ms  ${Bun.hash(JSON.stringify(answer)).toString(36).slice(0, 6)}`,
      );
    }
  }
  await driver.close();
}
