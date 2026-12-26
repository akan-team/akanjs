import { serve, ServiceModel } from "akanjs/service";
import { endpoint } from "../signal/endpoint";
import { Public } from "../signal/guards";
import { internal } from "../signal/internal";
import { serverSignal } from "../signal/serverSignal";
import { ServiceSignal } from "../signal/signalRegistry";
import { AkanLib } from "./akanLib";
import { AkanOption } from "./akanOption";
import { AkanServer } from "./akanServer";
import { makeSqliteEnv } from "./resolver/resolver.contract.fixture";

// Loaded by the servers of `akanApp.startRefusal.test.ts`, which names in the environment what is wrong with this one.
const declared = process.env.AKAN_TEST_DECLARED;

class ShopService extends serve("shop" as const, () => ({})) {}
const shopService = ServiceModel.from(ShopService);
class ShopEndpoint extends endpoint(shopService, ({ query }) => ({
  openShop: query(String, { guards: declared === "no guards" ? [] : [Public], path: "/shop/open" }).exec(() => "open"),
  shutShop: query(String, {
    guards: [Public],
    path: declared === "one path twice" ? "/shop/open" : "/shop/shut",
  }).exec(() => "shut"),
})) {}
class ShopInternal extends internal(shopService, ({ interval }) => ({
  ...(declared === "a job with no exec" ? { restockShop: interval(60_000) } : {}),
})) {}
class ShopSignal extends serverSignal(ShopEndpoint, ShopInternal) {}

export const server = new AkanServer(
  "refusedStartTest",
  makeSqliteEnv(process.cwd()),
  "all",
  new AkanLib("refusedStartTest", {
    databases: [],
    services: [{ service: shopService, signal: new ServiceSignal(ShopInternal, ShopEndpoint, ShopSignal) }],
    scalars: [],
    option: new AkanOption(),
  }),
);
