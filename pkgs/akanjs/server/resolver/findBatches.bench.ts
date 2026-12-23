import { DocumentSchema } from "akanjs/document";
import { ConformanceEnv } from "../../test/conformance";
import { openStatementModel } from "../metrics/statementModel.fixture";

const median = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];

/** The time `run` took, and the longest a timer due every millisecond was kept waiting by it. */
const measured = async (run: () => Promise<number>) => {
  let last = performance.now();
  let pause = 0;
  const timer = setInterval(() => {
    const now = performance.now();
    pause = Math.max(pause, now - last);
    last = now;
  }, 1);
  await Bun.sleep(20);
  pause = 0;
  const startedAt = performance.now();
  const rows = await run();
  const total = performance.now() - startedAt;
  await Bun.sleep(5);
  clearInterval(timer);
  return { rows, total, pause };
};

/** `bun server/resolver/findBatches.bench.ts [rows]`; Postgres too where AKAN_TEST_POSTGRES_URL is set. */
const rows = Number(process.argv[2] ?? 100_000);
for (const kind of ConformanceEnv.sqlDrivers("find in batches")) {
  const schema = new DocumentSchema().index({ removedAt: 1, ownerId: 1, createdAt: -1 });
  const { driver, Memo } = await openStatementModel(kind, 0, schema);
  const value = `(?, ?, ?, ${driver.dialect.docValuePlaceholder()})`;
  for (let at = 0; at < rows; at += 1000) {
    const batch = Array.from({ length: Math.min(1000, rows - at) }, (_, offset) => {
      const idx = at + offset;
      const doc = { title: `memo ${idx} ${"of some length ".repeat(12)}`, ownerId: `u${idx % 6 ? 1 : 0}`, score: idx };
      return [((idx * 7919) % rows).toString(16).padStart(24, "0"), idx, idx, JSON.stringify(doc)];
    });
    await driver.database
      .getConnection()
      .execute(
        `INSERT INTO "statMemo" ("id", "createdAt", "updatedAt", "_doc") VALUES ${batch.map(() => value).join(", ")}`,
        batch.flat(),
      );
  }
  await driver.database.getConnection().execute(kind === "postgres" ? "VACUUM ANALYZE" : "ANALYZE");
  for (const [name, query] of [
    ["one owner of six", { ownerId: "u0" }],
    ["every row", {}],
  ] as const) {
    const find = () => Memo.find(query as never).sort({ createdAt: 1 });
    const whole = async () => (await find()).length;
    const inBatches = async () => {
      let read = 0;
      for await (const batch of find().batches()) read += batch.length;
      return read;
    };
    for (const [way, run] of [
      ["read whole", whole],
      ["in batches", inBatches],
    ] as const) {
      const runs = [];
      for (let idx = 0; idx < 5; idx++) runs.push(await measured(run));
      const [total, pause] = [runs.map((run) => run.total), runs.map((run) => run.pause)].map(median);
      console.info(
        `${`${kind} ${rows} rows, ${name}, ${way}`.padEnd(52)}${String(runs[0]?.rows).padStart(7)} read in ${total?.toFixed(0).padStart(5)} ms, longest pause ${pause?.toFixed(0).padStart(5)} ms`,
      );
    }
  }
  await driver.close();
}
