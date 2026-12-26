import { afterEach, describe, expect, test } from "bun:test";
import { AppTimeZone } from "./appTimeZone";

const hostKey = Symbol.for("akan.hostTimeZone");
const own = process.env.TZ;
afterEach(() => {
  process.env.TZ = own;
  delete (globalThis as Record<symbol, unknown>)[hostKey];
});

const told = () => {
  const warned: string[] = [];
  AppTimeZone.tell({ warn: (message: string) => void warned.push(message) });
  return warned;
};

describe("AppTimeZone", () => {
  test("is the TZ of the process, over the one of the host, which it names once", () => {
    const env: NodeJS.ProcessEnv = { AKAN_PUBLIC_TIME_ZONE: "America/New_York", TZ: "Etc/UTC" };
    AppTimeZone.apply(env);
    AppTimeZone.apply(env);
    expect(env.TZ).toBe("America/New_York");
    process.env.TZ = env.TZ;
    expect(told()).toEqual([
      "This app keeps America/New_York, its i18n.timeZone in akan.config.ts, and not the TZ=Etc/UTC it was started with.",
    ]);
  });

  test.each([
    [{ AKAN_PUBLIC_TIME_ZONE: "Asia/Seoul" }, "Asia/Seoul"],
    [{ AKAN_PUBLIC_TIME_ZONE: "Asia/Seoul", TZ: "Asia/Seoul" }, "Asia/Seoul"],
    [{ AKAN_PUBLIC_TIME_ZONE: "", TZ: "Europe/Paris" }, "Europe/Paris"],
    [{}, undefined],
  ])("has nothing to say about %p", (given, expected) => {
    const env: NodeJS.ProcessEnv = { ...given };
    AppTimeZone.apply(env);
    expect(env.TZ).toBe(expected);
    expect(told()).toEqual([]);
  });

  test("moves the days, dayjs and the next run of a cron in a process that started elsewhere", async () => {
    const child = Bun.spawn([process.execPath, "--no-env-file", `${import.meta.dir}/appTimeZone.fixture.ts`], {
      env: { PATH: process.env.PATH, TZ: "Etc/UTC", AKAN_PUBLIC_TIME_ZONE: "America/New_York" },
      stdout: "pipe",
    });
    expect(JSON.parse(await new Response(child.stdout).text())).toEqual({
      midnight: "2026-03-08T05:00:00.000Z",
      written: "2026-03-08 03:00 -04:00",
      daily: "2026-03-08T08:00:00.000Z",
      worker: "America/New_York",
    });
  });
});
