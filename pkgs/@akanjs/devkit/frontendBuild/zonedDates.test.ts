import { describe, expect, test } from "bun:test";
import path from "node:path";
import { tempDirs } from "../test/testHelpers";
import { DateLocales } from "../transforms/dateLocales";
import { ZonedDates } from "./zonedDates";

const makeTempRoot = tempDirs("akan-zoned-dates-");
const workspaceRoot = path.resolve(import.meta.dir, "../../../..");
const fixture = path.join(import.meta.dir, "zonedDates.fixture.ts");

interface BuildOptions {
  target?: "browser" | "bun";
  entry?: string;
}

const run = async (file: string, timeZone: string) => {
  const child = Bun.spawn([process.execPath, file], {
    cwd: workspaceRoot,
    env: { ...process.env, TZ: timeZone },
    stdout: "pipe",
    stderr: "inherit",
  });
  return JSON.parse(await new Response(child.stdout).text()) as string[];
};

const built = async (timeZone: string, { target = "browser", entry = fixture }: BuildOptions = {}) => {
  const result = await Bun.build({
    entrypoints: [entry],
    outdir: await makeTempRoot(),
    target,
    define: {
      "process.env.AKAN_PUBLIC_LOCALES": JSON.stringify("en,ko"),
      "process.env.AKAN_PUBLIC_TIME_ZONE": JSON.stringify(timeZone),
    },
    metafile: true,
    plugins: [DateLocales.plugin(), ZonedDates.plugin(workspaceRoot)],
  });
  const [page] = result.outputs;
  if (!page) throw new Error("the fixture was not built");
  return { page: page.path, inputs: Object.keys(result.metafile?.inputs ?? {}) };
};

describe("ZonedDates", () => {
  test.each([
    ["America/New_York", "Asia/Seoul"],
    ["Asia/Seoul", "America/New_York"],
    ["Australia/Lord_Howe", "Etc/UTC"],
    ["Asia/Beirut", "America/New_York"],
    ["Etc/UTC", "Asia/Beirut"],
  ])("a page of an app in %s opened in %s computes with dayjs what a server there does", async (timeZone, visitor) => {
    const { page } = await built(timeZone);
    const [onServer, inBrowser] = await Promise.all([run(fixture, timeZone), run(page, visitor)]);
    expect(onServer.length).toBeGreaterThan(3000);
    expect(inBrowser).toEqual(onServer);
  });

  test("an app that names no zone, and a server bundle, hold dayjs alone", async () => {
    const isZoned = (inputs: string[]) => inputs.some((input) => input.endsWith("base/zonedDate.ts"));
    expect(isZoned((await built("Asia/Seoul")).inputs)).toBe(true);
    expect(isZoned((await built("")).inputs)).toBe(false);
    expect(isZoned((await built("Asia/Seoul", { target: "bun" })).inputs)).toBe(false);
  });

  test("reaches the ES modules of dayjs too", async () => {
    const entry = path.join(await makeTempRoot(), "page.ts");
    const [index, utc, timezone] = ["index.js", "plugin/utc/index.js", "plugin/timezone/index.js"].map((file) =>
      JSON.stringify(Bun.resolveSync(`dayjs/esm/${file}`, import.meta.dir)),
    );
    await Bun.write(
      entry,
      `import dayjs from ${index}; import utc from ${utc}; import timezone from ${timezone};
dayjs.extend(utc); dayjs.extend(timezone);
const at = dayjs("2026-12-25T02:30:00Z");
process.stdout.write(JSON.stringify([at.format(), at.tz().format(), dayjs("2026-12-25 02:30").toISOString()]));`,
    );
    const { page } = await built("America/New_York", { entry });
    expect(await run(page, "Asia/Seoul")).toEqual([
      "2026-12-24T21:30:00-05:00",
      "2026-12-24T21:30:00-05:00",
      "2026-12-25T07:30:00.000Z",
    ]);
  });
});
