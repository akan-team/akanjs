import { describe, expect, test } from "bun:test";
import path from "node:path";
import type { SoakReading } from "./probe";
import { SoakGrowth } from "./SoakGrowth";
import { SoakProcesses } from "./SoakProcesses";

const reading = (objects: Record<string, number>, files = 10): SoakReading => ({
  pid: 1,
  role: "replica",
  nth: 1,
  heapBytes: 0,
  nativeBytes: 0,
  rssBytes: 0,
  files,
  timers: 0,
  objects,
});

describe("SoakGrowth", () => {
  test("tells what every batch adds from what one built once or let go of late", () => {
    const steady = [100, 400, 400, 400, 390].map((count) => reading({ Object: count }));
    expect(new SoakGrowth(steady, 100).of("objects")).toBe(0);

    const growing = [100, 200, 150, 350, 450].map((count, batch) => reading({ Object: count, Map: 5 }, 10 + batch));
    const growth = new SoakGrowth(growing, 100);
    expect(growth.of("objects")).toBe(1);
    expect(growth.of("files")).toBe(0.01);
    expect(growth.types()).toEqual([["Object", 1]]);
  });

  test("counts none of what the engine makes for itself", () => {
    expect(SoakGrowth.objectsOf(reading({ Object: 3, Structure: 9, FunctionExecutable: 9, WeakRef: 9 }))).toBe(3);
  });
});

test("a process is found out for what it keeps for good, and not for what it lets go of after ten minutes", async () => {
  const processes = await SoakProcesses.open();
  const server = Bun.spawn([process.execPath, path.join(import.meta.dir, "holding.fixture.ts")], {
    stdio: ["ignore", "pipe", "inherit"],
    env: { ...process.env, ...processes.env({ aheadMs: 12 * 60_000 }) },
  });
  try {
    const { value } = await server.stdout.getReader().read();
    const origin = new TextDecoder().decode(value).trim();
    let visitor = 0;
    const leftBy = async (page: string) => {
      const readings: SoakReading[] = [];
      for (let batch = 0; batch < 4; batch += 1) {
        for (let visit = 0; visit < 100; visit += 1) await fetch(`${origin}${page}?visitor=${visitor++}`);
        readings.push(...(await processes.read()).values());
      }
      const growth = new SoakGrowth(readings, 100);
      return { objects: Math.round(growth.of("objects")), timers: growth.of("timers") };
    };
    expect(await leftBy("/lets-go")).toEqual({ objects: 0, timers: 0 });
    expect((await leftBy("/keeps")).objects).toBeGreaterThanOrEqual(1);
  } finally {
    server.kill("SIGKILL");
    await server.exited;
    await processes.close();
  }
}, 30_000);
