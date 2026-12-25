import { openQueue, type QueueKind } from "./queue.conformance.fixture";

// A process that takes the "mail" jobs at `AKAN_TEST_QUEUE` and ends none: the test kills it while one runs.
const { kind, location, leaseMs } = JSON.parse(process.env.AKAN_TEST_QUEUE ?? "{}") as {
  kind: QueueKind;
  location: string;
  leaseMs: number;
};
const { queue } = await openQueue(kind, location, { leaseMs });
queue.registerProcessWorker("mail", async (job) => {
  process.stdout.write(`running ${job.attemptsMade}\n`);
  await new Promise(() => undefined);
});
setInterval(() => undefined, 1_000);
