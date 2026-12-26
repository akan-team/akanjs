import { appendFileSync } from "node:fs";
import path from "node:path";
import { serve, ServiceModel } from "akanjs/service";
import { endpoint } from "../signal/endpoint";
import type { Guard, GuardScope } from "../signal/guard";
import { Public } from "../signal/guards";
import { internal } from "../signal/internal";
import { serverSignal } from "../signal/serverSignal";
import type { SignalContext } from "../signal/signalContext";
import { ServiceSignal } from "../signal/signalRegistry";
import { until } from "../test/until";
import { AkanLib } from "./akanLib";
import { AkanOption } from "./akanOption";
import { AkanServer } from "./akanServer";
import { makeSqliteEnv } from "./resolver/resolver.contract.fixture";

// Loaded by the servers of `callerLeaves.integration.test.ts`, which reads what they tell from this folder.
const dir = process.env.AKAN_TEST_CALLER_LEAVES_DIR ?? "";
process.chdir(dir);
const note = (file: "asked" | "told", line: string) => appendFileSync(path.join(dir, file), `${line}\n`);

const hasLeft = (context: SignalContext) =>
  context.transport === "http"
    ? context.getHttpContext().req.signal.aborted
    : context.getWebSocketContext().ws.readyState !== WebSocket.OPEN;

/** Asks for the caller's address first once the caller has gone, and lets only the claimed one pass. */
class OfficeOnlyAfterTheCallerLeft implements Guard {
  static name = "OfficeOnlyAfterTheCallerLeft";
  static scope: GuardScope = "account";
  async canPass(context: SignalContext): Promise<boolean> {
    note("asked", "asked");
    await until(() => hasLeft(context), 5_000);
    const address = context.getClientIp();
    note("told", String(address));
    return address === "203.0.113.9";
  }
}

class LeavingService extends serve("leaving" as const, () => ({})) {}
const leavingService = ServiceModel.from(LeavingService);
const letIn = () => {
  note("told", "let in");
  return "let in";
};
class LeavingEndpoint extends endpoint(leavingService, ({ query, message }) => ({
  awake: query(String, { guards: [Public], mcp: false }).exec(() => "awake"),
  officeQuery: query(String, { guards: [OfficeOnlyAfterTheCallerLeft], mcp: false }).exec(letIn),
  hello: message(String, { guards: [Public] }).exec(() => "hello"),
  officeMessage: message(String, { guards: [OfficeOnlyAfterTheCallerLeft] }).exec(letIn),
})) {}
class LeavingInternal extends internal(leavingService, () => ({})) {}
class LeavingSignal extends serverSignal(LeavingEndpoint, LeavingInternal) {}

export const server = new AkanServer(
  "callerLeavesTest",
  makeSqliteEnv(path.join(dir, String(process.env.AKAN_REPLICA_IDX ?? 0))),
  "all",
  new AkanLib("callerLeavesTest", {
    databases: [],
    services: [{ service: leavingService, signal: new ServiceSignal(LeavingInternal, LeavingEndpoint, LeavingSignal) }],
    scalars: [],
    option: new AkanOption(),
  }),
);
