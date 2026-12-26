import { afterAll, setDefaultTimeout } from "bun:test";
import { existsSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { hookLimitMs } from "./hookLimit";
import { SignalSandbox } from "./signalSandbox";
import { TestDataDir } from "./testDataDir";
import { isUiTest } from "./uiTest.preload";

const isSignalTarget = process.env.AKAN_TEST_SIGNAL === "1";
const setupFile = path.resolve("srvkit/signalTest.spec.ts");

if (isSignalTarget && !isUiTest) {
  //? Before the runtime's graph loads, so no module it imports holds the unguarded fetch or socket functions.
  SignalSandbox.install();
  const closeDataDir = TestDataDir.open();
  //? Bun gives a hook five seconds, and booting the target's server in one takes longer while other test files boot.
  setDefaultTimeout(hookLimitMs());
  afterAll(async () => {
    const { terminateSignalTestContext } = await import("./signalTestRuntime");
    await terminateSignalTestContext();
    closeDataDir();
  });
  if (/\.signal\.test\.tsx?$/.test(Bun.main) && existsSync(setupFile)) await import(pathToFileURL(setupFile).href);
}
