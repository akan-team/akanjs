import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import path from "node:path";
import { Any, Binary, type Dayjs, dayjs, ID, Int } from "akanjs/base";
import { ConstantRegistry, deserialize, via } from "akanjs/constant";
import {
  type AkanJob,
  getDefaultInjectRegistry,
  getDefaultLiveRegistry,
  getSolidConfig,
  SolidPubSub,
  SolidQueue,
} from "akanjs/service";
import type { ArgInfo } from "../../signal/endpointInfo";
import { type Internal, internal } from "../../signal/internal";
import { serverSignal } from "../../signal/serverSignal";
import { TestFolders } from "../../test/testFolders";
import { JobArgs } from "./jobArgs";
import { ServerResolverTestEndpoint, serverResolverTestServiceModel, validId } from "./resolver.contract.fixture";
import { ScheduleResolver } from "./scheduleResolver";
import { SignalResolver } from "./signal.resolver";

class GrownOrder extends via((f) => ({
  name: f(String),
  express: f(Boolean, { default: false }),
  note: f(String, { default: "" }),
  tags: f([String]),
  late: f(String).optional(),
})) {}
class RequiredOrder extends via((f) => ({ name: f(String), late: f(String) })) {}
ConstantRegistry.buildScalar("jobArgsGrownOrder", GrownOrder, { GrownOrder });
ConstantRegistry.buildScalar("jobArgsRequiredOrder", RequiredOrder, { RequiredOrder });

type Queues = Record<string, (...args: unknown[]) => Promise<AkanJob>>;

const got: unknown[][] = [];
const failed: string[] = [];
const keep = (...args: unknown[]) => {
  got.push(args.slice(0, -1));
  return true;
};
const onFailed = (_job: AkanJob, error: unknown) => void failed.push(String(error));

class ArgsInternal extends internal(serverResolverTestServiceModel, (builder) => ({
  storeFile: builder
    .process(Boolean, { onFailed })
    .msg("file", Binary)
    .msg("pages", [Binary])
    .msg("preview", Binary, { nullable: true })
    .exec(keep as never),
  bill: builder
    .process(Boolean, { onFailed })
    .msg("orderId", ID)
    .msg("amount", Int)
    .msg("at", Date)
    .msg("note", Any)
    .exec(keep as never),
  ship: builder
    .process(Boolean, { onFailed })
    .msg("order", GrownOrder)
    .msg("others", [GrownOrder])
    .exec(keep as never),
  send: builder
    .process(Boolean, { onFailed })
    .msg("order", RequiredOrder)
    .exec(keep as never),
})) {}
class ArgsSignal extends serverSignal(ServerResolverTestEndpoint, ArgsInternal) {}

const bytes = (...values: number[]) => Uint8Array.from(values);
const until = async (condition: () => boolean, timeoutMs = 10_000) => {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`condition not met within ${timeoutMs}ms`);
    await Bun.sleep(5);
  }
};

describe("the arguments of a job", () => {
  let queue: SolidQueue;
  let signal: Queues;

  beforeEach(async () => {
    const { dir } = TestFolders.make("akan-job-args");
    queue = Object.assign(new SolidQueue(), {
      config: getSolidConfig({ solid: { filePath: path.join(dir, "queue.db"), queuePollIntervalMs: 20 } }),
      queueName: "job-args",
      workerId: "worker",
    });
    await queue.onInit();
    ScheduleResolver.resolve(ArgsInternal, Object.assign(new ArgsInternal(), { queue }) as unknown as Internal, "all");
    const registry = getDefaultInjectRegistry();
    registry.adaptor.set(SolidPubSub, new SolidPubSub());
    const SignalRef = SignalResolver.resolveServerSignal(ArgsSignal, { registry, live: getDefaultLiveRegistry() });
    signal = Object.assign(new SignalRef(), { queue }) as unknown as Queues;
  });
  afterEach(async () => {
    await queue.onDestroy();
    got.length = 0;
    failed.length = 0;
  });

  test("reach the worker as they were given, bytes too", async () => {
    await signal.storeFile(bytes(104, 105), [Buffer.from("a"), bytes()], null, { attempts: 1 });
    await until(() => got.length + failed.length > 0);
    expect(failed).toEqual([]);
    const [[file, pages, preview]] = got as [[Uint8Array, Uint8Array[], null]];
    expect([file, ...pages].every((value) => value instanceof Uint8Array)).toBe(true);
    expect([[...file], pages.map((page) => [...page]), preview]).toEqual([[104, 105], [[97], []], null]);
  });

  test("of a job queued before bytes were kept as base64 are read as well", async () => {
    await queue.registerProcessQueue("storeFile", [bytes(104, 105), [Buffer.from("a"), bytes()], null]);
    await queue.registerProcessQueue("bill", [validId, 3, dayjs("2026-01-02T03:04:05.000Z"), { left: 1 }]);
    await until(() => got.length + failed.length > 1);
    expect(failed).toEqual([]);
    const [file, pages, preview] = got.find((args) => args.length === 3) as [Uint8Array, Uint8Array[], null];
    expect([[...file], pages.map((page) => [...page]), preview]).toEqual([[104, 105], [[97], []], null]);
    const [orderId, amount, at, note] = got.find((args) => args.length === 4) as [string, number, Dayjs, object];
    expect([orderId, amount, at.toISOString(), note]).toEqual([validId, 3, "2026-01-02T03:04:05.000Z", { left: 1 }]);
  });

  test("of a job queued before its scalar gained a field take the field's default", async () => {
    await queue.registerProcessQueue("ship", [{ name: "a" }, [{ name: "b" }]]);
    await until(() => got.length + failed.length > 0);
    expect(failed).toEqual([]);
    const filled = { express: false, note: "", tags: [], late: null };
    expect(got).toEqual([[{ name: "a", ...filled }, [{ name: "b", ...filled }]]]);

    await queue.registerProcessQueue("send", [{ name: "a" }], { attempts: 1 });
    await until(() => failed.length > 0);
    expect(failed).toEqual([expect.stringContaining('Missing value for "late" (String)')]);
  });

  test("lacking a field are refused where the job is queued now, a default or not", async () => {
    await expect(signal.ship({ name: "a" }, [])).rejects.toThrow('Missing value for "express" (Boolean)');
    await expect(signal.ship(new GrownOrder(), [{ name: "b" }])).rejects.toThrow('Missing value for "express"');
  });

  test("are kept in a form that a worker of the version before reads", () => {
    const info = { type: "msg", name: "file", argRef: Binary, arrDepth: 0 } as unknown as ArgInfo;
    const [kept] = JSON.parse(JSON.stringify(JobArgs.queued("storeFile", [info], [bytes(104, 105)]))) as unknown[];
    expect([...(deserialize(Binary as never, 0, kept, { key: "file" }) as unknown as Uint8Array)]).toEqual([104, 105]);
  });

  test("that the worker would refuse are refused where the job is queued", async () => {
    const at = dayjs();
    const refused = [
      signal.bill(validId, "three", at, null),
      signal.bill("order-1", 3, at, null),
      signal.bill(validId, 3, undefined, null),
      signal.storeFile({ 0: 104 }, [], null),
      signal.storeFile(bytes(1)),
    ];
    const outcomes = await Promise.allSettled(refused);
    expect(outcomes.map(({ status }) => status)).toEqual(Array(refused.length).fill("rejected"));
    await Bun.sleep(60);
    expect({ got, failed }).toEqual({ got: [], failed: [] });
  });
});
