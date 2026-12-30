import { afterAll, expect, setSystemTime, test } from "bun:test";
import type { DocumentRowView } from "akanjs/document";
import type { LiveChange } from "akanjs/service";
import { type ChangedRows, LiveChangeLog } from "./liveChangeLog";

interface Read {
  refName: string;
  room: number;
  cursor: string;
  /** How many changes had been written when the list was read. */
  after: number;
}

const randomOf = (seed: number) => {
  let state = seed;
  return (below: number) => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) % below;
  };
};
const models = ["article", "memo"];

afterAll(() => void setSystemTime());

test.each([1, 2, 3, 4, 5, 6])("two servers vouch for no read that a change came after, on walk %d", (seed) => {
  const random = randomOf(seed);
  let now = Date.UTC(2026, 0, 1);
  setSystemTime(new Date(now));
  const servers = [0, 1].map(() => new LiveChangeLog(random(2) ? {} : { maxBytes: 400_000 }));
  for (const server of servers)
    for (const refName of models) server.track(refName, (text) => JSON.parse(text) as DocumentRowView);
  const written: { refName: string; room: number }[] = [];
  const reads: Read[] = [];
  const write = (refName: string, room: number, by: number) => {
    const id = `change ${written.length}`;
    const change = { refName, next: JSON.stringify({ room }) } as unknown as LiveChange;
    servers[by]?.wrote(id, change);
    servers[by]?.placed(refName, id);
    servers[1 - by]?.heard(change, id);
    written.push({ refName, room });
  };
  const pace = [1, 40, 2_000][random(3)] as number;
  let vouched = 0;
  for (let step = 0; step < 14_000; step++) {
    const turn = random(1_000);
    const [refName, by] = [models[random(10) ? 0 : 1] as string, random(2)];
    if (turn < 900) write(refName, random(200), by);
    else if (turn < 902) for (let n = 0; n < 1_000; n++) write("article", 200, by);
    else if (turn === 902 && !random(6)) for (const server of servers) server.lost();
    else if (turn === 903) now -= random(20_000);
    else if (turn < 950) {
      const room = random(201);
      reads.push({ refName, room, after: written.length, cursor: servers[by]?.cursor(refName, { room }) as string });
    } else if (reads.length) {
      const read = reads[Math.max(0, reads.length - 1 - random(random(2) ? 30 : 400))] as Read;
      const touches = ({ next }: ChangedRows) => (next as unknown as { room: number }).room === read.room;
      if (!servers[by]?.vouches(read.refName, { room: read.room }, [read.cursor], touches)) continue;
      vouched += 1;
      const missed = written.findIndex(
        (change, idx) => idx >= read.after && change.refName === read.refName && change.room === read.room,
      );
      expect(missed).toBe(-1);
    }
    if (!random(3)) now += random(pace);
    setSystemTime(new Date(now));
  }
  expect(vouched).toBeGreaterThan(20);
});
