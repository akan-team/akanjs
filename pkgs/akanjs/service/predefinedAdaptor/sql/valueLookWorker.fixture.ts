import { createDocumentQueryHelper, DocumentSchema } from "akanjs/document";
import { LookedStore, type StoredLook } from "./valueLook.fixture";

const q = createDocumentQueryHelper();
const at = { createdAt: 1, id: 1 } as const;

export const leastTurns = 11;
export type WorkerRole = "reads" | "writes" | "indexes";
export interface WorkerReport {
  role: WorkerRole;
  turns: number;
  /** Reads held to the index of the value. */
  held: number;
  wrong: string[];
}

/**
 * Two rooms whose rows without a parent are always `waiting` of them, without a gap in `score`: the writer adds as many
 * new ones as it takes old ones away, in one transaction. So each read can be judged by itself, whoever writes meanwhile.
 */
export class WaitingRooms {
  static readonly waiting = { big: 400, small: 50 } as const;
  static readonly schema = () =>
    new DocumentSchema()
      .index({ removedAt: 1, room: 1, ...at }, { name: "by_room" })
      .index({ removedAt: 1, parent: 1, ...at }, { name: "by_parent" });

  static rowOf(room: string, score: number, createdAt = score, parent = ""): StoredLook {
    const id = Bun.hash(`${room} ${score}`).toString(16).padStart(24, "0");
    return { id, createdAt, doc: { room, score, phase: "open", tags: [], ...(parent && { parent }) } };
  }

  static readonly rows = () => [
    ...Array.from({ length: 6000 }, (_, idx) =>
      WaitingRooms.rowOf(`r${idx % 60}`, idx, idx % 500, idx % 5 ? "" : `p${idx}`),
    ),
    ...Object.entries(WaitingRooms.waiting).flatMap(([room, waiting]) =>
      Array.from({ length: waiting }, (_, idx) => WaitingRooms.rowOf(room, idx)),
    ),
  ];
}

const seen = { big: 0, small: 0 };
const work: Record<WorkerRole, (looked: LookedStore, report: WorkerReport) => Promise<void>> = {
  reads: async ({ store }, report) => {
    //? Another number at each turn: a read that found its index gone would go out without a look for the rest of the run.
    const limit = 20 + (report.turns % 30);
    for (const [room, waiting] of Object.entries(WaitingRooms.waiting) as ["big" | "small", number][]) {
      const query = q.all({ room }, q.empty("parent"));
      const reads: Record<string, () => Promise<boolean>> = {
        "the newest": async () => {
          const scores = (await store.find(query, { limit })).map((row) => Number(row.score));
          const first = scores[0] ?? -1;
          const isNewer = first >= seen[room];
          seen[room] = first;
          return isNewer && scores.length === limit && scores.every((score, idx) => score === first - idx);
        },
        "the oldest": async () => {
          const rows = await store.find(query, { limit, sort: { createdAt: 1 } });
          return rows.length === limit && rows.every((row, idx) => row.score === Number(rows[0]?.score) + idx);
        },
        "all of them": async () => new Set(await store.findIds(query)).size === waiting,
        "their number": async () => (await store.count(query)) === waiting,
        "an insight": async () => (await store.insight(query)).count === waiting,
      };
      for (const [name, read] of Object.entries(reads)) if (!(await read())) report.wrong.push(`${room}: ${name}`);
    }
  },
  writes: async (looked, report) => {
    await looked.sqlite.transaction(async () => {
      for (const room of Object.keys(WaitingRooms.waiting)) {
        const [first] = await looked.store.find({ room }, { limit: 1 });
        const last = Number(first?.score);
        const added = 1 + (report.turns % 15);
        await looked.insert(Array.from({ length: added }, (_, idx) => WaitingRooms.rowOf(room, last + 1 + idx)));
        const waiting = q.all({ room }, q.empty("parent"));
        const oldest = await looked.store.findIds(waiting, { limit: added, sort: { createdAt: 1 } });
        const change = report.turns % 3 ? "DELETE FROM" : "UPDATE";
        const filled = report.turns % 3 ? "" : `SET "_doc" = json_set("_doc", '$.parent', 'done')`;
        await looked.sqlite
          .getConnection()
          .prepare(`${change} "lookRow" ${filled} WHERE "id" IN (SELECT "value" FROM json_each(?))`)
          .run(JSON.stringify(oldest));
      }
    });
    await Bun.sleep(1);
  },
  //? What a start does with the indexes, at once and again: those of another version of the app go, and come back.
  indexes: async (looked, { turns }) => {
    const { sqlite } = looked;
    if (turns % 2) {
      const name = turns % 4 === 1 ? "by_room" : "by_parent";
      await sqlite.getConnection().execute(`DROP INDEX IF EXISTS "${name}"`);
      return;
    }
    const next = await LookedStore.start(WaitingRooms.schema(), { file: looked.file });
    await next.sqlite.analyze();
    await next.close();
    await Bun.sleep(30);
  },
};

if (import.meta.main) {
  const [file, role, ms] = process.argv.slice(2) as [string, WorkerRole, string];
  const looked = await LookedStore.start(WaitingRooms.schema(), { file });
  const report: WorkerReport = { role, turns: 0, held: 0, wrong: [] };
  const end = performance.now() + Number(ms);
  const { sent } = await looked.watch(async () => {
    for (; performance.now() < end || report.turns < leastTurns; report.turns++)
      await work[role](looked, report).catch((error: unknown) => void report.wrong.push(String(error)));
  });
  report.held = sent.filter(LookedStore.isHeld).length;
  await looked.close();
  process.stdout.write(`\n${JSON.stringify({ ...report, wrong: report.wrong.slice(0, 5) })}\n`);
}
