import { afterAll, setDefaultTimeout } from "bun:test";
import { SignalSandbox } from "./signalSandbox";

const isSignalTarget = process.env.AKAN_TEST_SIGNAL === "1";

if (isSignalTarget) {
  //? Before the runtime's graph loads, so no module it imports holds the unguarded fetch or socket functions.
  SignalSandbox.install();
  //? Bun gives a hook five seconds, and booting the target's server in one takes longer while other test files boot.
  setDefaultTimeout(30_000);
  afterAll(async () => {
    const { terminateSignalTestContext } = await import("./signalTestRuntime");
    await terminateSignalTestContext();
  });
}
