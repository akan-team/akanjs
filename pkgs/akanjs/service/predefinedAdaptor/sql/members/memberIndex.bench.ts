import { createDocumentQueryHelper, type DocumentQuery, DocumentSchema } from "akanjs/document";
import { ConformanceEnv, type SqlDriverKind } from "../../../../test/conformance";
import { SqlDocumentStore } from "../SqlDocumentStore";
import { heldConstant, heldDatabase } from "./memberModel.fixture";

/**
 * `bun service/predefinedAdaptor/sql/members/memberIndex.bench.ts [sqlite|postgres] [rows]`: filters on an element of a
 * list and writes, before and after the list is declared in an index, and how long the filling holds the event loop.
 */
const kind = (process.argv[2] ?? "sqlite") as SqlDriverKind;
const rows = Number(process.argv[3] ?? 1_000_000);
const q = createDocumentQueryHelper();
const driver = await ConformanceEnv.openSqlDriver(kind);
const { database, dialect } = driver;
const client = database.getConnection();
const plainSchema = () =>
  new DocumentSchema()
    .index({ removedAt: 1, createdAt: -1 })
    .index({ removedAt: 1, status: 1, createdAt: -1 })
    .index({ removedAt: 1, owner: 1, createdAt: -1 });
const storeOf = (schema: DocumentSchema) => new SqlDocumentStore(database, heldConstant, heldDatabase, schema, dialect);

let seed = 7;
const random = (below: number) => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return Math.floor((seed / 0x7fffffff) * below);
};
const person = () => `u${random(100_000)}`;
const people = (count: number) => Array.from({ length: count }, person);
const idOf = (row: number) => row.toString(16).padStart(24, "0");
const docOf = (row: number) => {
  const scattered = (row * 7919) % rows;
  return {
    org: `o${random(100)}`,
    owner: person(),
    title: `row ${row} ${"x".repeat(200)}`,
    parts: [],
    nums: [],
    rank: random(1000),
    status: ["open", "done", "stuck"][random(3)],
    members: [...people(4), ...(scattered < 20 ? ["few"] : []), ...(scattered < rows / 20 ? ["many"] : [])],
    tags: [`t${random(1000)}`, "all"],
  };
};

const settle = async () => {
  if (kind !== "postgres") return;
  await client.execute("VACUUM ANALYZE");
  await client.execute("CHECKPOINT");
};
const timed = async (work: () => Promise<unknown>, times = 5) => {
  const taken: number[] = [];
  for (let at = 0; at < times; at++) {
    //? A count is kept until something is written, so each run follows a write.
    await database.setMeta("bench", String(at));
    const from = performance.now();
    await work();
    taken.push(performance.now() - from);
  }
  return `${taken.sort((a, b) => a - b)[times >> 1]?.toFixed(2)} ms`;
};
const perSecond = async (write: (at: number) => Promise<unknown>, times = 3000) => {
  const from = performance.now();
  for (let at = 0; at < times; at++) await write(at);
  return Math.round((times * 1000) / (performance.now() - from));
};
const measure = async (name: string, store: SqlDocumentStore) => {
  const filters: [string, DocumentQuery][] = [
    ["a member of 20 rows", { members: "few" }],
    ["a member of one row in 20", { members: "many" }],
    ["a member of none", { members: "nobody" }],
    ["a tag of one row in 1000", { tags: "t77" }],
    ["a tag of every row", { tags: "all" }],
    ["a member of one row in 20, and a status", { members: "many", status: "open" }],
    ["a tag of every row, and a rare rank", { tags: "all", rank: 3 }],
    ["a tag of every row, and a rank of none", { tags: "all", rank: -1 }],
    ["an owner or a member", q.any({ owner: "u5" }, { members: "u5" })],
  ];
  console.info(name);
  for (const [label, filter] of filters) {
    const page = await timed(async () => await store.find(filter, { sort: { createdAt: -1 }, limit: 20 }));
    const count = await timed(async () => await store.count(filter), 3);
    console.info(`  ${label}: page ${page}, count ${count}`);
  }
  const one = () => ({ id: idOf(random(rows)) });
  const created = await perSecond(async (at) => await store.create(docOf(rows + at)));
  const others = await perSecond(async (at) => await store.updateOneByQuery(one(), { rank: at }));
  const lists = await perSecond(async () => await store.updateOneByQuery(one(), { members: people(5) }));
  const removed = await perSecond(async () => await store.removeOneByQuery(one()));
  console.info(
    `  a second: ${created} creates, ${others} updates of another field, ${lists} of a list, ${removed} removes`,
  );
};

const plain = storeOf(plainSchema());
await plain.ensure();
for (let from = 0; from < rows; from += 1000)
  await plain.importRows(
    Array.from({ length: Math.min(1000, rows - from) }, (_, idx) => from + idx).map((row) => ({
      id: idOf(row),
      createdAt: row,
      updatedAt: row,
      removedAt: null,
      _doc: docOf(row),
    })),
  );
await settle();
await measure(`${kind}, ${rows} rows, no index of a list`, plain);

const pauses: number[] = [];
let isFilling = true;
const watch = async () => {
  for (let last = performance.now(); isFilling;) {
    await Bun.sleep(1);
    const now = performance.now();
    pauses.push(now - last - 1);
    last = now;
  }
  const sorted = pauses.toSorted((a, b) => a - b);
  const at = (share: number) => sorted[Math.floor((sorted.length - 1) * share)]?.toFixed(0);
  return `the event loop was held ${at(0.5)} ms (median), ${at(0.99)} ms (99 %), ${at(1)} ms (longest)`;
};
const watched = watch();
const listed = storeOf(
  plainSchema().index({ removedAt: 1, members: 1, createdAt: -1 }).index({ removedAt: 1, tags: 1 }),
);
const startedAt = performance.now();
const since = () => `${((performance.now() - startedAt) / 1000).toFixed(1)} s`;
await listed.ensure();
console.info(`started after ${since()}`);
while ((await database.listMeta("members:")).some(({ value }) => value !== "done")) await Bun.sleep(100);
console.info(`two lists filled after ${since()}`);
isFilling = false;
console.info(await watched);
await Bun.sleep(500);
await settle();
await measure("with { removedAt: 1, members: 1, createdAt: -1 } and { removedAt: 1, tags: 1 }", listed);
await listed.close();
await driver.close();
