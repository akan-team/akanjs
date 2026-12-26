import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Any, dayjs, Int, type PrimitiveScalar } from "akanjs/base";
import { ConstantRegistry, deserialize, via } from "akanjs/constant";
import { type AkanJob, getDefaultInjectRegistry, getDefaultLiveRegistry, SolidPubSub } from "akanjs/service";
import {
  newBackend,
  type OpenedQueue,
  openQueue,
  type QueueKind,
} from "../../service/predefinedAdaptor/queue.conformance.fixture";
import { type Internal, internal } from "../../signal/internal";
import { serverSignal } from "../../signal/serverSignal";
import { ConformanceEnv } from "../../test/conformance";
import { JobArgs } from "./jobArgs";
import { ServerResolverTestEndpoint, serverResolverTestServiceModel } from "./resolver.contract.fixture";
import { ScheduleResolver } from "./scheduleResolver";
import { SignalResolver } from "./signal.resolver";

class JobParcel extends via((f) => ({ counts: f(Map, { of: Int }) })) {}
ConstantRegistry.buildScalar("jobParcel", JobParcel, { JobParcel });

class JobOrder extends via((f) => ({
  name: f(String),
  counts: f(Map, { of: Int }),
  slots: f(Map, { of: [Int] }),
  days: f(Map, { of: Date }),
  parcel: f(JobParcel),
  parcels: f([JobParcel]),
  byShop: f(Map, { of: JobParcel as unknown as typeof PrimitiveScalar }),
  extra: f(Any),
  limits: f(Map, { of: Int, default: () => new Map([["tea", 9]]) }),
})) {}
ConstantRegistry.buildScalar("jobOrder", JobOrder, { JobOrder });

const got: unknown[][] = [];
const failed: string[] = [];
class OrderInternal extends internal(serverResolverTestServiceModel, (builder) => ({
  ship: builder
    .process(Boolean, { onFailed: (_job: AkanJob, error: unknown) => void failed.push(String(error)) })
    .msg("order", JobOrder)
    .msg("others", [JobOrder])
    .msg("note", Any)
    .msg("totals", Map, { nullable: true })
    .exec(((...args: unknown[]) => {
      got.push(args.slice(0, -1));
      return true;
    }) as never),
})) {}
class OrderSignal extends serverSignal(ServerResolverTestEndpoint, OrderInternal) {}

const day = "2026-01-02T03:04:05.000Z";
const counts = () => new Map([["tea", 3]]);
const orderOf = (name: string) => ({
  name,
  counts: counts(),
  slots: new Map([["mon", [9, 18]]]),
  days: new Map([["seoul", dayjs(day)]]),
  parcel: { counts: counts() },
  parcels: [{ counts: counts() }],
  byShop: new Map([["a", { counts: counts() }]]),
  extra: { counts: counts() },
  limits: counts(),
});
const wireOf = (name: string) => ({
  name,
  counts: { tea: 3 },
  slots: { mon: [9, 18] },
  days: { seoul: day },
  parcel: { counts: { tea: 3 } },
  parcels: [{ counts: { tea: 3 } }],
  byShop: { a: { counts: { tea: 3 } } },
  extra: { counts: { tea: 3 } },
  limits: { tea: 3 },
});
const received = (name: string) => ({ ...orderOf(name), extra: { counts: { tea: 3 } } });

const kinds: QueueKind[] = ["solid", ...(ConformanceEnv.has("job arguments", "redis") ? (["bull"] as const) : [])];

describe.each(kinds)("a scalar given to a job on the %s queue", (kind) => {
  let backend: Awaited<ReturnType<typeof newBackend>>;
  let opened: OpenedQueue;
  let ship: (...args: unknown[]) => Promise<AkanJob>;

  beforeEach(async () => {
    backend = await newBackend(kind);
    opened = await openQueue(kind, backend.location);
    const { queue } = opened;
    ScheduleResolver.resolve(
      OrderInternal,
      Object.assign(new OrderInternal(), { queue }) as unknown as Internal,
      "all",
    );
    const registry = getDefaultInjectRegistry();
    registry.adaptor.set(SolidPubSub, new SolidPubSub());
    const SignalRef = SignalResolver.resolveServerSignal(OrderSignal, { registry, live: getDefaultLiveRegistry() });
    const signal = Object.assign(new SignalRef(), { queue }) as unknown as { ship: typeof ship };
    ship = async (...args) => await signal.ship(...args);
  });
  afterEach(async () => {
    await opened.close();
    await backend.remove();
    got.length = 0;
    failed.length = 0;
  });

  const handled = async () => {
    const deadline = Date.now() + 5_000;
    while (!got.length && !failed.length && Date.now() < deadline) await Bun.sleep(5);
    expect(failed).toEqual([]);
    return got[0] ?? [];
  };

  test("reaches the handler with every entry of its Map fields", async () => {
    await ship(orderOf("plain"), [new JobOrder(orderOf("built") as never)], { counts: counts() }, counts(), {
      attempts: 1,
    });
    const [order, others, note, totals] = await handled();
    expect(order).toEqual(received("plain"));
    expect(others).toEqual([received("built")]);
    expect([note, totals]).toEqual([{ counts: { tea: 3 } }, counts()]);
  });

  test("is read from an older job, whose Map fields are objects, empty or not there", async () => {
    const { limits: _later, ...emptied } = { ...wireOf("emptied"), counts: {}, byShop: {} };
    await opened.queue.registerProcessQueue("ship", [wireOf("kept"), [emptied], {}], { attempts: 1 });
    const [order, others] = await handled();
    expect(order).toEqual(received("kept"));
    const limits = new Map([["tea", 9]]);
    expect(others).toEqual([{ ...received("emptied"), counts: new Map(), byShop: new Map(), limits }]);
  });
});

test("a scalar given to a job is kept in a form that a worker of the version before reads", () => {
  const infos = [{ type: "msg", name: "order", argRef: JobOrder, arrDepth: 0 }] as unknown as Parameters<
    typeof JobArgs.queued
  >[1];
  const [kept] = JSON.parse(JSON.stringify(JobArgs.queued("ship", infos, [orderOf("plain")]))) as unknown[];
  expect(kept).toEqual(wireOf("plain"));
  expect(deserialize(JobOrder as never, 0, kept, { key: "order" })).toMatchObject({ counts: { tea: 3 } });
});
