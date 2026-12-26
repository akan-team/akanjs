import { drainMicrotasks } from "bun:jsc";
import { appendFileSync } from "node:fs";
import { Logger } from "akanjs/common";
import { ParentChannel } from "./parentChannel";
import { ShutdownManager } from "./shutdownManager";

const say = (line: string) => appendFileSync(process.env.PROCESS_EXIT_LOG as string, `${line}\n`);

//? Over once both ways out wait for it, so that neither exit is asked for before the other is waiting.
const stopped = Promise.withResolvers<void>();
let asked = 0;
const stop = () => {
  asked += 1;
  if (asked === 2) stopped.resolve();
  return stopped.promise;
};
const logger = new Logger("processExit");
new ParentChannel(
  { logger, serverMode: "all", shutdownTimeoutMs: 30_000, status: "running", stop },
  { setMinSev: () => undefined },
  () => null,
).register();
ShutdownManager.register(logger, stop);
process.on("exit", () => {
  say("first listener");
  drainMicrotasks();
});
process.on("exit", (code) => say(`last listener, code ${code}`));
process.send?.({ type: "hello" });
