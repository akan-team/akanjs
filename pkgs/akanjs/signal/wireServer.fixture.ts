import { FetchClient } from "akanjs/fetch";
import { AkanLib, AkanOption, type DatabaseModule } from "akanjs/server";
import { serve, ServiceModel } from "akanjs/service";
import { type BuildEndpoint, endpoint, internal, serverSignal, SignalRegistry } from "akanjs/signal";
import { TestServer } from "../test/testServer";

export type WireClient = Record<string, (...args: unknown[]) => Promise<unknown>> & {
  clone: (option: Parameters<FetchClient["clone"]>[0]) => WireClient;
};
interface WireServerProps {
  endpoints?: (builder: BuildEndpoint) => Record<string, unknown>;
  databases?: DatabaseModule[];
  option?: AkanOption;
}

class WireService extends serve("wire" as const, () => ({})) {}
const wireSrv = ServiceModel.from(WireService);

/** A real server with nothing on it but these endpoints and models, and how a client of it is made. */
export const wireServerOf = (
  appName: string,
  { endpoints = () => ({}), databases = [], option = new AkanOption() }: WireServerProps,
) => {
  class WireEndpoint extends endpoint(wireSrv, endpoints as never) {}
  class WireInternal extends internal(wireSrv, () => ({})) {}
  const signal = SignalRegistry.registerService(
    "wire",
    WireInternal,
    WireEndpoint,
    serverSignal(WireEndpoint, WireInternal),
  );
  const server = new TestServer(
    { repoName: "akan", serveDomain: "example.com", appName, environment: "testing", operationMode: "local" },
    new AkanLib(appName, { databases, services: [{ service: wireSrv, signal }], scalars: [], option }),
  );
  const signals = [signal, ...databases.map((module) => module.signal)];
  return {
    server,
    /** After `init()`, which gives the server its port. */
    open: (option: Parameters<FetchClient["clone"]>[0] = {}) =>
      FetchClient.from(...signals).clone({ connect: false, ...option }) as unknown as WireClient,
  };
};
