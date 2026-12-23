import { ID, Int } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import {
  by,
  type DatabaseCls,
  DatabaseRegistry,
  type DocumentQuery,
  documentQueryHelper as q,
  DocumentSchema,
  from,
  into,
} from "akanjs/document";
import { ConformanceEnv, type SqlDriver } from "../../../../test/conformance";
import { SqlDocumentStore } from "../SqlDocumentStore";

class BenchLineInput extends via((f) => ({ org: f(ID), room: f(ID), text: f(String, { text: "desc" }) })) {}
class BenchLineObject extends via(BenchLineInput, () => ({})) {}
class BenchLineLight extends via(BenchLineObject, ["org", "room"] as const, () => ({})) {}
class BenchLineFull extends via(BenchLineObject, BenchLineLight, () => ({})) {}
class BenchLineInsight extends via(BenchLineFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
const constant = ConstantRegistry.buildModel(
  "benchLine",
  BenchLineInput,
  BenchLineObject,
  BenchLineFull,
  BenchLineLight,
  BenchLineInsight,
  { BenchLineInput, BenchLineObject, BenchLineFull, BenchLineLight, BenchLineInsight },
);
class BenchLineFilter extends from(BenchLineFull, () => ({ query: {}, sort: {} })) {}
class BenchLineDoc extends by(BenchLineFull) {}
class BenchLineModel extends into(BenchLineDoc, BenchLineFilter, constant, () => ({})) {}
const database = DatabaseRegistry.buildModel(
  "benchLine",
  BenchLineInput as unknown as DatabaseCls<InstanceType<typeof BenchLineInput>>,
  BenchLineDoc,
  BenchLineModel,
  BenchLineObject,
  BenchLineInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  BenchLineFilter,
);

const tenants = 301;
const roomsPerTenant = 10;
const idOf = (kind: number, idx: number) => `${kind}${idx.toString(16).padStart(23, "0")}`;

let seed = 7;
const random = () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
};
const median = (times: number[]) => times.sort((a, b) => a - b)[Math.floor(times.length / 2)];

const fill = async (driver: SqlDriver, rows: number) => {
  const vocabulary = Array.from({ length: 4000 }, (_, idx) => `w${idx.toString(36)}word`);
  const conn = driver.database.getConnection();
  for (let start = 0; start < rows; start += 1000)
    await driver.database.transaction(async () => {
      const batch = Array.from({ length: Math.min(1000, rows - start) }, (_, offset) => {
        const tenant = Math.floor(Math.exp(random() * Math.log(tenants + 1))) - 1;
        const words = Array.from({ length: 12 }, () => vocabulary[Math.floor(random() * random() * 4000)]);
        if (random() < 0.25) words[3] = "meeting";
        if (random() < 0.02) words[5] = "budget";
        const room = idOf(2, tenant * roomsPerTenant + Math.floor(random() * roomsPerTenant));
        const doc = { org: idOf(1, tenant), room, text: words.join(" ") };
        return [idOf(3, start + offset), start + offset, start + offset, JSON.stringify(doc)];
      });
      const value = `(?, ?, ?, ${driver.dialect.docValuePlaceholder()})`;
      await conn.execute(
        `INSERT INTO "benchLine" ("id", "createdAt", "updatedAt", "_doc") VALUES ${batch.map(() => value).join(", ")}`,
        batch.flat(),
      );
    });
};

/** `bun service/predefinedAdaptor/sql/search/tenantSearch.bench.ts [rows] [tokenizer]`; Postgres too where AKAN_TEST_POSTGRES_URL is set. */
const rows = Number(process.argv[2] ?? 100_000);
const tokenizer = process.argv[3] ?? "unicode61 remove_diacritics 2";
for (const kind of ConformanceEnv.sqlDrivers("tenant search")) {
  let driver = await ConformanceEnv.openSqlDriver(kind, { search: { enabled: false, tokenizer } });
  const open = async () => {
    const schema = new DocumentSchema()
      .index({ removedAt: 1, org: 1, createdAt: -1 })
      .index({ room: 1, createdAt: -1 });
    const store = new SqlDocumentStore(driver.database, constant, database, schema, driver.dialect);
    await store.ensure();
    return store;
  };
  await open();
  await fill(driver, rows);
  driver = await driver.reconfigure({ enabled: true, tokenizer });
  const indexedAt = performance.now();
  const store = await open();
  console.info(
    `${kind}: ${rows} lines of ${tenants} tenants, indexed in ${Math.round(performance.now() - indexedAt)} ms`,
  );
  //? Until Postgres has analysed a table it was just filled with, its plan may read every match before the tenant's.
  if (kind === "postgres") await driver.database.getConnection().execute("VACUUM ANALYZE");
  const cases: [string, DocumentQuery][] = [];
  for (const [size, tenant] of [
    ["largest", 0],
    ["middle", 30],
    ["small", 299],
  ] as const) {
    const org = idOf(1, tenant);
    const count = await store.count({ org });
    const rooms = Array.from({ length: roomsPerTenant }, (_, idx) => idOf(2, tenant * roomsPerTenant + idx));
    for (const word of ["meeting", "budget"]) {
      cases.push([`${word}, ${size} tenant (${count})`, q.all({ org }, q.search(word, { prefix: true }))]);
      cases.push([
        `${word}, ${size} tenant's rooms by list`,
        q.all({ room: q.oneOf(rooms) }, q.search(word, { prefix: true })),
      ]);
    }
  }
  cases.push(["meeting, every tenant", q.search("meeting", { prefix: true })]);
  console.info(`${"search".padEnd(44)}first 20 ms    count ms       found`);
  for (const [name, query] of cases) {
    const lists: number[] = [];
    const counts: number[] = [];
    let ids: string[] = [];
    let found = 0;
    for (let run = 0; run < 7; run++) {
      const listedAt = performance.now();
      ids = await store.findIds(query, { limit: 20 });
      lists.push(performance.now() - listedAt);
      // A count is kept until something is written, so a write goes before each.
      await store.updateOneByQuery({ id: idOf(3, run) }, { text: `written ${run}` });
      const countedAt = performance.now();
      found = await store.count(query);
      counts.push(performance.now() - countedAt);
    }
    const [listed, counted] = [median(lists), median(counts)].map((ms) => ms.toFixed(2).padStart(11));
    console.info(
      `${name.padEnd(44)}${listed} ${counted} ${String(found).padStart(11)}  ${Bun.hash(ids.join()).toString(36).slice(0, 6)}`,
    );
  }
  const writes: number[] = [];
  for (let run = 0; run < 200; run++) {
    const writtenAt = performance.now();
    await store.create({ org: idOf(1, 5), room: idOf(2, 51), text: `written ${run} meeting` });
    writes.push(performance.now() - writtenAt);
  }
  console.info(`one write: ${median(writes).toFixed(3)} ms`);
  await driver.close();
}
