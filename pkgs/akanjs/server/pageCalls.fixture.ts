import path from "node:path";
import { serve, ServiceModel } from "akanjs/service";
import { endpoint } from "../signal/endpoint";
import { Public } from "../signal/guards";
import { internal } from "../signal/internal";
import { Ip } from "../signal/internalArg";
import { serverSignal } from "../signal/serverSignal";
import { ServiceSignal } from "../signal/signalRegistry";
import { AkanLib } from "./akanLib";
import { AkanOption } from "./akanOption";
import { AkanServer } from "./akanServer";
import { makeSqliteEnv } from "./resolver/resolver.contract.fixture";

// Loaded by the servers of `pageCalls.integration.test.ts`, which writes the artifact into this folder first.
const dir = process.env.AKAN_TEST_PAGE_CALLS_DIR ?? "";
process.chdir(dir);

class CallerService extends serve("pageCaller" as const, () => ({})) {}
const callerService = ServiceModel.from(CallerService);
class CallerEndpoint extends endpoint(callerService, ({ query }) => ({
  callerAddress: query(String, { guards: [Public] })
    .with(Ip, { nullable: true })
    .exec((address) => address ?? "unknown"),
})) {}
class CallerInternal extends internal(callerService, () => ({})) {}
class CallerSignal extends serverSignal(CallerEndpoint, CallerInternal) {}

export const server = new AkanServer(
  "pageCallsTest",
  makeSqliteEnv(path.join(dir, String(process.env.AKAN_REPLICA_IDX ?? 0))),
  "all",
  new AkanLib("pageCallsTest", {
    databases: [],
    services: [{ service: callerService, signal: new ServiceSignal(CallerInternal, CallerEndpoint, CallerSignal) }],
    scalars: [],
    option: new AkanOption(),
  }),
);
