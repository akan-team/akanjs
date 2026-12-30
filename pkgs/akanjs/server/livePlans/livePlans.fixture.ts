import { spyOn } from "bun:test";
import { setTestEnv } from "../../store/store.fixture";
import { PlanBrowser } from "./PlanBrowser.fixture";

/** What a page waits before it asks again, in a plan: a second is 50 milliseconds. */
const hurry = 20;

/** The servers and the client the plans are played with; `akanjs` is loaded here, once the environment is set. */
export const openLivePlans = async ({ redis }: { redis?: string } = {}) => {
  setTestEnv("livePlans");
  PlanBrowser.install();
  const { Backoff, Logger } = await import("akanjs/common");
  const { WsHeartbeat } = await import("../../fetch/client/wsHeartbeat");
  const { PlanServer } = await import("./PlanServer.fixture");
  const { PlanSeed } = await import("./PlanSeed.fixture");
  const { wakeAnswerMs } = WsHeartbeat;
  const { delay } = Backoff;
  //? A plan writes to rows that are gone and over lines that are cut, and each refusal is told.
  const quiet = [spyOn(Logger, "error"), spyOn(Logger, "warn"), spyOn(Logger.prototype, "warn")];
  for (const spy of quiet) spy.mockImplementation(() => undefined);
  const waiting = spyOn(Backoff, "delay").mockImplementation((...args) => delay(...args) / hurry);
  Object.assign(WsHeartbeat, { wakeAnswerMs: 60 });
  const servers = await PlanServer.open({ redis });
  return {
    servers,
    PlanSeed,
    close: async () => {
      for (const server of servers) await server.stop();
      for (const spy of [waiting, ...quiet]) spy.mockRestore();
      Object.assign(WsHeartbeat, { wakeAnswerMs });
      PlanBrowser.remove();
    },
  };
};
