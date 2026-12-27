/** What the thread is told once. `flags` counts the commits in its first place, and its second is set when it is to end. */
export interface CheckpointTask {
  file: string;
  flags: Int32Array;
  synchronous: string;
  pages: number;
}

/**
 * The whole program of the thread that copies a SQLite log into its file. It sleeps until a commit wakes it, and copies
 * beside the writers. What they wrote meanwhile is copied with them shut out once the log is long: SQLite starts a log
 * over only where all of it is copied, so it would grow for as long as somebody writes.
 */
export const checkpointThreadCode = `
const { Database } = require("bun:sqlite");
const { closeSync, openSync, readSync, statfsSync } = require("node:fs");
const gatherMs = 20;
const failedMs = 1000;
const roomyBytes = 2 ** 30;
self.onmessage = ({ data: { file, flags, synchronous, pages } }) => {
  const db = new Database(file, { readwrite: true, create: false });
  db.run("PRAGMA synchronous = " + synchronous);
  const wal = openSync(file + "-wal", "r");
  const head = Buffer.alloc(32);
  const own = Buffer.alloc(8);
  let last = { salts: "", copied: 0 };
  // Each frame carries the salts of its log, and past the end of the log are those of an earlier one.
  const look = () => {
    if (readSync(wal, head, 0, 32, 0) < 32) return { salts: "", log: 0, copied: 0, left: 0 };
    const salts = head.toString("hex", 16, 24);
    const frame = 24 + head.readUInt32BE(8);
    const isOfLog = (at) => readSync(wal, own, 0, 8, 40 + (at - 1) * frame) === 8 && own.toString("hex") === salts;
    let log = 0;
    let past = 1;
    for (; isOfLog(past); past *= 2) log = past;
    while (past - log > 1) {
      const middle = Math.floor((log + past) / 2);
      if (isOfLog(middle)) log = middle;
      else past = middle;
    }
    const copied = salts === last.salts ? last.copied : 0;
    return { salts, log, copied, left: log - copied };
  };
  const copy = (mode, { salts, copied: before }) => {
    const [, log, copied] = db.query("PRAGMA wal_checkpoint(" + mode + ")").values()[0];
    if (copied > before) last = { salts, copied };
    return { isFurther: copied > before, isWhole: copied === log };
  };
  // On a nearly full disk a long log would take the room the rows need. Some volumes do not tell.
  const isCramped = () => {
    try {
      const { bavail, bsize } = statfsSync(file);
      return bavail * bsize < roomyBytes;
    } catch {
      return false;
    }
  };
  const follow = () => {
    let now = look();
    while (now.left >= pages) {
      const { isFurther, isWhole } = copy("PASSIVE", now);
      if (!isFurther) return;
      now = look();
      const most = (isCramped() ? 2 : 8) * pages;
      const isPast = now.log >= 1.5 * most;
      if (!isWhole || !now.left || now.log < most || (now.left > pages / 2 && !isPast)) continue;
      db.run("PRAGMA busy_timeout = " + (isPast ? 250 : 10));
      copy("FULL", now);
      now = look();
    }
  };
  postMessage("ready");
  let heard = 0;
  while (!Atomics.load(flags, 1)) {
    Atomics.wait(flags, 0, heard);
    Atomics.wait(flags, 1, 0, gatherMs);
    heard = Atomics.load(flags, 0);
    try {
      follow();
    } catch {
      Atomics.wait(flags, 1, 0, failedMs);
    }
  }
  closeSync(wal);
  db.close();
  postMessage("over");
};
`;
