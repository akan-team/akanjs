import { SolidQueue } from "./solidQueue.adaptor";
import { getSolidConfig } from "./solidSqlite";

const [role = "", filePath = ""] = process.argv.slice(2);
const queue = new SolidQueue();
Object.assign(queue, {
  config: getSolidConfig({ solid: { filePath, queueLeaseMs: 900, queuePollIntervalMs: 60 } }),
  queueName: "stopped-server",
  workerId: role,
  logger: { error: () => undefined, warn: () => undefined, verbose: () => undefined },
});
await queue.onInit();
if (role === "busy") await queue.registerProcessQueue("mail", ["long"], { attempts: 2 });
queue.registerProcessWorker("mail", async () => {
  console.info(`${role} runs`);
  await new Promise(() => undefined);
});
console.info(`${role} ready`);
