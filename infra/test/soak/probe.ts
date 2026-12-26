import { heapStats } from "bun:jsc";
import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { SoakClock } from "./SoakClock";

/**
 * Loaded into every process of a server through `BUN_OPTIONS=--preload`. At SIGUSR2 it lets AKAN_SOAK_AHEAD_MS go by on
 * the clock of the process, collects the heap and writes what is left of it to `<AKAN_SOAK_DIR>/<pid>.json`.
 */
export interface SoakReading {
  pid: number;
  role: string;
  /** Readings taken in this process, this one included. */
  nth: number;
  heapBytes: number;
  /** What the allocator holds for Bun itself and for buffers, which no heap object counts. */
  nativeBytes: number;
  rssBytes: number;
  files: number;
  timers: number;
  objects: Record<string, number>;
  /** By the place that makes them, the collections that hold the most; read with AKAN_SOAK_HOLDERS alone. */
  holders?: Record<string, { size: number; count: number }>;
}

const folder = process.env.AKAN_SOAK_DIR;
const fileFolder = existsSync("/proc/self/fd") ? "/proc/self/fd" : "/dev/fd";
const live = new Set<WeakRef<Map<unknown, unknown> | Set<unknown>>>();
const madeAt = new WeakMap<object, string>();

//? A heap snapshot names no place, and a built server's private fields no name: the constructor's caller has both.
const watchCollections = () => {
  const noted = <T extends object>(NativeClass: T): T =>
    new Proxy(NativeClass, {
      construct: (target, args, called) => {
        const made = Reflect.construct(target as never, args, called) as Map<unknown, unknown>;
        const lines = (new Error().stack ?? "").split("\n").slice(2, 6);
        madeAt.set(made, lines.map((line) => line.trim().replace(/^at /, "")).join(" < "));
        live.add(new WeakRef(made));
        return made;
      },
    });
  globalThis.Map = noted(Map);
  globalThis.Set = noted(Set);
};

const holdersNow = () => {
  const places: Record<string, { size: number; count: number }> = {};
  for (const ref of live) {
    const held = ref.deref();
    if (!held) {
      live.delete(ref);
      continue;
    }
    const place = (places[madeAt.get(held) ?? "?"] ??= { size: 0, count: 0 });
    place.size += held.size;
    place.count += 1;
  }
  return Object.fromEntries(
    Object.entries(places)
      .filter(([, { size, count }]) => size + count > 20)
      .sort(([, a], [, b]) => b.size + b.count - (a.size + a.count))
      .slice(0, 400),
  );
};

if (folder) {
  const clock = new SoakClock();
  const aheadMs = Number(process.env.AKAN_SOAK_AHEAD_MS ?? 0);
  if (aheadMs) clock.install();
  const withHolders = process.env.AKAN_SOAK_HOLDERS === "1";
  if (withHolders) watchCollections();
  //? A replica is started with `-e`, whose entry has no name.
  const role = path
    .basename(Bun.main || "unknown")
    .replace(/\.\w+$/, "")
    .replace("[eval]", "replica");
  const file = path.join(folder, `${process.pid}.json`);
  let nth = 0;
  const read = async () => {
    const asked = path.join(folder, "ahead");
    await clock.run(existsSync(asked) ? Number(readFileSync(asked, "utf8")) : aheadMs);
    //? What a finalizer or a settled promise lets go of is collected only a turn later.
    for (let turn = 0; turn < 3; turn += 1) {
      Bun.gc(true);
      await clock.rest(30);
    }
    Bun.gc(true);
    const { heapSize, objectTypeCounts, mimalloc } = heapStats() as ReturnType<typeof heapStats> & {
      mimalloc?: { allocated?: { current?: number } };
    };
    nth += 1;
    const reading: SoakReading = {
      pid: process.pid,
      role,
      nth,
      heapBytes: heapSize,
      nativeBytes: mimalloc?.allocated?.current ?? 0,
      rssBytes: process.memoryUsage.rss(),
      files: readdirSync(fileFolder).length,
      timers: clock.timers,
      objects: { ...objectTypeCounts },
      ...(withHolders ? { holders: holdersNow() } : {}),
    };
    writeFileSync(`${file}.part`, JSON.stringify(reading));
    renameSync(`${file}.part`, file);
  };
  process.on("SIGUSR2", () => void read());
  writeFileSync(file, JSON.stringify({ pid: process.pid, role, nth: 0 }));
}
