import path from "node:path";
import { serve, ServiceModel } from "akanjs/service";
import { endpoint } from "../signal/endpoint";
import type { Guard, GuardScope } from "../signal/guard";
import { Public } from "../signal/guards";
import { internal } from "../signal/internal";
import type { InternalArg } from "../signal/internalArg";
import { serverSignal } from "../signal/serverSignal";
import type { SignalContext } from "../signal/signalContext";
import { ServiceSignal } from "../signal/signalRegistry";
import { AkanLib } from "./akanLib";
import { AkanOption } from "./akanOption";
import { AkanServer } from "./akanServer";
import { makeSqliteEnv } from "./resolver/resolver.contract.fixture";

// Loaded by the servers of `callerHops.integration.test.ts`, which writes the artifact into this folder first.
const dir = process.env.AKAN_TEST_CALLER_HOPS_DIR ?? "";
process.chdir(dir);

class AskedAddresses implements InternalArg<string> {
  getArg(context: SignalContext) {
    const by = (proxies: string) => context.getClientIp({ proxies });
    return JSON.stringify({
      general: context.getClientIp(),
      narrow: by("10.0.0.2"),
      wide: by("private, 198.51.100.0/24"),
      none: by("none"),
    });
  }
}
class FromOffice implements Guard {
  static name = "FromOffice";
  static scope: GuardScope = "account";
  canPass(context: SignalContext) {
    return context.getClientIp({ proxies: "10.0.0.2" }) === "203.0.113.9";
  }
}

class CallerService extends serve("caller" as const, () => ({})) {}
const callerService = ServiceModel.from(CallerService);
class CallerEndpoint extends endpoint(callerService, ({ query, mutation, message }) => ({
  callerAddresses: query(String, { guards: [Public] })
    .with(AskedAddresses)
    .exec((asked) => asked),
  sendCallerAddresses: mutation(String, { guards: [Public] })
    .body("note", String)
    .with(AskedAddresses)
    .exec((_note, asked) => asked),
  sayCallerAddresses: message(String, { guards: [Public] })
    .with(AskedAddresses)
    .exec((asked) => asked),
  officeOnly: query(String, { guards: [FromOffice] }).exec(() => "in"),
})) {}
class CallerInternal extends internal(callerService, () => ({})) {}
class CallerSignal extends serverSignal(CallerEndpoint, CallerInternal) {}

export const server = new AkanServer(
  "callerHopsTest",
  makeSqliteEnv(path.join(dir, String(process.env.AKAN_REPLICA_IDX ?? 0))),
  "all",
  new AkanLib("callerHopsTest", {
    databases: [],
    services: [{ service: callerService, signal: new ServiceSignal(CallerInternal, CallerEndpoint, CallerSignal) }],
    scalars: [],
    option: new AkanOption(),
  }),
);
