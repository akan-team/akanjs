import { expect, test } from "bun:test";
import path from "node:path";
import { tempDirs } from "../test/testHelpers";
import { ZonedDates } from "./zonedDates";

const makeTempRoot = tempDirs("akan-zoned-clocks-");
const workspaceRoot = path.resolve(import.meta.dir, "../../../..");

const shownBy = async (timeZone: string, visitor: string) => {
  const result = await Bun.build({
    entrypoints: [path.join(import.meta.dir, "zonedClocks.fixture.ts")],
    outdir: await makeTempRoot(),
    target: "browser",
    define: { "process.env.AKAN_PUBLIC_TIME_ZONE": JSON.stringify(timeZone) },
    plugins: [ZonedDates.plugin(workspaceRoot)],
  });
  const child = Bun.spawn([process.execPath, result.outputs[0]?.path ?? ""], {
    env: { ...process.env, TZ: visitor },
    stdout: "pipe",
    stderr: "inherit",
  });
  return JSON.parse(await new Response(child.stdout).text()) as string[];
};

test.each([
  ["Asia/Seoul", "America/New_York"],
  ["America/New_York", "Asia/Seoul"],
  ["Asia/Seoul", "Europe/Berlin"],
])("in an app of %s opened in %s, a day of another place is cut where its clocks cut it", async (timeZone, visitor) => {
  expect(await shownBy(timeZone, visitor)).toEqual(await shownBy("", "Etc/UTC"));
});
