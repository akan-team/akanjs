import { drainMicrotasks } from "bun:jsc";
import { appendFileSync, openSync, writeSync } from "node:fs";
import type { BackendEnv } from "akanjs/base";
import type { AkanJob } from "akanjs/service";
import { internal } from "../signal/internal";
import { serverSignal } from "../signal/serverSignal";
import { DatabaseSignal } from "../signal/signalRegistry";
import { AkanServer } from "./akanServer";
import { createCrossLib, CrossItemEndpoint, crossItemServiceModel, CrossItemSlice } from "./multiInstance.fixture";

const log = process.env.JOB_AT_STOP_LOG as string;
const say = (line: string) => appendFileSync(log, `${line}\n`);

//? A server whose exit listeners were skipped ends with code 0 and says nothing: only these notes tell how it left.
const wayOut = openSync(`${log}.way-out`, "a");
const note = (step: string) => writeSync(wayOut, `${performance.now().toFixed(1)} ${step}\n`);
const leaving = process as unknown as Record<"exit" | "reallyExit", (code?: number) => never>;
for (const way of ["exit", "reallyExit"] as const) {
  const leave = leaving[way];
  leaving[way] = (code) => {
    note(`${way}(${code}), ${process.listenerCount("exit")} listening`);
    return leave.call(process, code);
  };
}
process.on("beforeExit", () => note("nothing left to do"));

class BillInternal extends internal(crossItemServiceModel, (builder) => ({
  bill: builder
    .process(Boolean, { onFailed: (_job, error) => say(`failed ${String(error)}`) })
    .msg("title", String)
    .exec(async (_title, job) => {
      say(`run ${job.attemptsMade}`);
      await Bun.sleep(60_000);
      return true;
    }),
  tidy: builder.destroy().exec(() => say("tidied")),
})) {}
class BillSignal extends serverSignal(CrossItemEndpoint, BillInternal) {}

const env = JSON.parse(process.env.AKAN_TEST_INSTANCE_ENV ?? "{}") as BackendEnv;
const lib = createCrossLib(new DatabaseSignal(BillInternal, CrossItemEndpoint, CrossItemSlice, BillSignal));
const real = new AkanServer("crossTest", env, "all", lib);

export const server = {
  start: async () => {
    await real.start({ listen: true, web: false });
    //? What waits runs inside the exit then, the exit of a second stop too.
    process.on("exit", () => drainMicrotasks());
    process.on("exit", (code) => {
      note("listener called");
      say(`exit ${code}`);
      note("listener done");
    });
    await real.getSignal<{ bill: (title: string) => Promise<AkanJob> }>("crossItem").bill("long");
  },
};
if (import.meta.main) await server.start();
