import { appendFileSync } from "node:fs";
import type { BackendEnv } from "akanjs/base";
import type { AkanJob } from "akanjs/service";
import { internal } from "../signal/internal";
import { serverSignal } from "../signal/serverSignal";
import { DatabaseSignal } from "../signal/signalRegistry";
import { AkanServer } from "./akanServer";
import { createCrossLib, CrossItemEndpoint, crossItemServiceModel, CrossItemSlice } from "./multiInstance.fixture";

const say = (line: string) => appendFileSync(process.env.JOB_AT_STOP_LOG as string, `${line}\n`);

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
    process.on("exit", (code) => say(`exit ${code}`));
    await real.getSignal<{ bill: (title: string) => Promise<AkanJob> }>("crossItem").bill("long");
  },
};
if (import.meta.main) await server.start();
