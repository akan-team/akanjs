import { Int } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import { by, type DatabaseCls, DatabaseRegistry, from, into } from "akanjs/document";
import {
  EndpointCacheControl,
  PageCacheControl,
  type PageCacheDrop,
  serve,
  ServiceModel,
  WebsocketAdaptorRole,
} from "akanjs/service";
import { endpoint } from "../signal/endpoint";
import type { Guard, GuardScope } from "../signal/guard";
import { Public } from "../signal/guards";
import { HostContext } from "../signal/hostContext";
import { internal } from "../signal/internal";
import { Ip } from "../signal/internalArg";
import { serverSignal } from "../signal/serverSignal";
import type { SignalContext } from "../signal/signalContext";
import { DatabaseSignal } from "../signal/signalRegistry";
import { slice } from "../signal/slice";
import { AkanLib } from "./akanLib";
import { AkanOption } from "./akanOption";
import { WsCredentialRevocation } from "./routing/wsCredentialRevocation";

const CrossItemInput = via((f) => ({ title: f(String), category: f(String), score: f(Int, { default: 0 }) }));
const CrossItemObject = via(CrossItemInput, () => ({}));
const CrossItemLight = via(CrossItemObject, ["title", "category", "score"] as const, () => ({}));
const CrossItemFull = via(CrossItemObject, CrossItemLight, () => ({}));
const CrossItemInsight = via(CrossItemFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) }));
export const crossItemConstant = ConstantRegistry.buildModel(
  "crossItem",
  CrossItemInput,
  CrossItemObject,
  CrossItemFull,
  CrossItemLight,
  CrossItemInsight,
  { CrossItemInput, CrossItemObject, CrossItemFull, CrossItemLight, CrossItemInsight },
);

class CrossItemFilter extends from(CrossItemFull, (filter) => ({
  query: {
    inCategory: filter()
      .arg("category", String)
      .query((category) => ({ category })),
  },
  sort: {},
})) {}
class CrossItemDoc extends by(CrossItemFull) {}
class CrossItemModel extends into(CrossItemDoc, CrossItemFilter, crossItemConstant, () => ({})) {}
const crossItemDatabase = DatabaseRegistry.buildModel(
  "crossItem",
  CrossItemInput as unknown as DatabaseCls<InstanceType<typeof CrossItemInput>>,
  CrossItemDoc,
  CrossItemModel,
  CrossItemObject,
  CrossItemInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  CrossItemFilter,
);

export class CrossItemService extends serve(crossItemDatabase, ({ plug }) => ({
  endpointCache: plug(EndpointCacheControl),
  pageCache: plug(PageCacheControl),
  websocket: plug(WebsocketAdaptorRole),
})) {
  readonly droppedPages: PageCacheDrop[] = [];
  override async onInit() {
    this.websocket.onPageDrop?.((drop) => this.droppedPages.push(drop));
  }
}
export const crossItemServiceModel = ServiceModel.fromModel(CrossItemService, crossItemConstant, crossItemDatabase);

class HostNamed implements Guard {
  static name = "HostNamed";
  static scope: GuardScope = "account";
  canPass(context: SignalContext): boolean {
    return HostContext.of(context) !== null;
  }
}

class CrossItemInternal extends internal(crossItemServiceModel, () => ({})) {}
export class CrossItemEndpoint extends endpoint(crossItemServiceModel, (builder) => ({
  revokeCrossSession: builder
    .mutation(Boolean, { guards: [Public] })
    .body("sid", String)
    .exec((sid) => {
      WsCredentialRevocation.revoke({ sid: [sid] });
      return true;
    }),
  crossSlowAnswer: builder
    .query(String, { guards: [Public], cache: 60_000 })
    .param("category", String)
    .exec(async () => {
      const answer = crypto.randomUUID();
      await Bun.sleep(400);
      return answer;
    }),
  dropCrossAnswer: builder
    .mutation(Boolean, { guards: [Public] })
    .body("args", [String], { nullable: true })
    .exec(function (args) {
      const { crossItemService } = this as unknown as { crossItemService: CrossItemService };
      return crossItemService.endpointCache.invalidate("crossSlowAnswer", args ?? undefined);
    }),
  dropCrossPages: builder
    .mutation(Boolean, { guards: [Public] })
    .body("tag", String)
    .exec(function (tag) {
      const { crossItemService } = this as unknown as { crossItemService: CrossItemService };
      return crossItemService.pageCache.invalidate({ tags: [tag] });
    }),
  droppedCrossPages: builder.query([String], { guards: [Public] }).exec(function () {
    const { crossItemService } = this as unknown as { crossItemService: CrossItemService };
    return crossItemService.droppedPages.map((drop) => JSON.stringify(drop));
  }),
  crossHostRole: builder
    .query(String, { guards: [Public] })
    .with(HostContext)
    .exec((host) => (host as { role: string }).role),
  crossHostRoleOrNone: builder
    .query(String, { guards: [Public] })
    .with(HostContext, { nullable: true })
    .exec((host) => (host as { role: string } | null)?.role ?? "none"),
  crossForNamed: builder.query(String, { guards: [HostNamed] }).exec(() => "for the named"),
  crossCallerAddress: builder
    .message(String, { guards: [Public] })
    .with(Ip, { nullable: true })
    .exec((address) => address ?? "unknown"),
})) {}
export class CrossItemSlice extends slice(
  crossItemServiceModel,
  { guards: { root: Public, get: Public, cru: Public } },
  (init) => ({
    inCategory: init({ guards: [Public] })
      .param("category", String)
      .live()
      .exec(function (category) {
        return (this as unknown as { crossItemService: CrossItemService }).crossItemService.queryInCategory(category);
      }),
  }),
) {}
class CrossItemServerSignal extends serverSignal(CrossItemEndpoint, CrossItemInternal) {}

export const crossItemSignal = new DatabaseSignal(
  CrossItemInternal,
  CrossItemEndpoint,
  CrossItemSlice,
  CrossItemServerSignal,
);

export const createCrossLib = (signal: DatabaseSignal = crossItemSignal) =>
  new AkanLib("crossTest", {
    databases: [
      {
        constant: crossItemConstant,
        database: crossItemDatabase,
        service: crossItemServiceModel,
        signal,
      },
    ],
    services: [],
    scalars: [],
    option: new AkanOption(),
  });
