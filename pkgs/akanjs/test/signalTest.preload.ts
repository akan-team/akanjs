import { afterAll } from "bun:test";
import { SignalSandbox } from "./signalSandbox";

const isSignalTarget = process.env.AKAN_TEST_SIGNAL === "1";

if (isSignalTarget) {
  //? Before the runtime's graph loads, so no module it imports holds the unguarded fetch or socket functions.
  SignalSandbox.install();
  afterAll(async () => {
    const { terminateSignalTestContext } = await import("./signalTestRuntime");
    await terminateSignalTestContext();
  });
}
