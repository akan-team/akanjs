import { afterEach, describe, expect, test } from "bun:test";
import type { QueueAdaptor, QueueStats } from "akanjs/service";
import { until } from "../../test/until";
import { metricRegistry } from "./metricRegistry";
import { QueueGauges } from "./queueGauges";

const statsOf = (stats: Partial<QueueStats>): QueueStats => ({
  name: "sendMail",
  waiting: 0,
  delayed: 0,
  running: 0,
  failed: 0,
  oldestWaitingMs: 0,
  ...stats,
});

const samplesOf = (queue: string) =>
  metricRegistry
    .snapshot()
    .filter(({ name }) => name.startsWith("akan_queue_"))
    .flatMap(({ name, samples }) =>
      samples.flatMap(({ labels, ...sample }) =>
        labels.queue === queue && "value" in sample ? [`${name} ${labels.state ?? ""} ${sample.value}`] : [],
      ),
    );

describe("QueueGauges", () => {
  const warnings: string[] = [];
  const running: QueueGauges[] = [];
  const gauges = () => {
    const created = new QueueGauges({ warn: (message: string) => void warnings.push(message) });
    running.push(created);
    return created;
  };
  const queueOf = (stats?: QueueAdaptor["stats"]) => ({ stats }) as QueueAdaptor;

  afterEach(() => {
    for (const started of running.splice(0)) started.stop();
    warnings.length = 0;
  });

  test("the first replica shows the whole queue by name and state", async () => {
    const asked: string[][] = [];
    const queue = queueOf(async (names) => {
      asked.push(names);
      return [statsOf({ waiting: 3, delayed: 1, failed: 2, oldestWaitingMs: 1_500 })];
    });
    gauges().start({ queue, names: ["sendMail"] }, 0);
    await until(() => samplesOf("sendMail").length === 5);
    expect(asked).toEqual([["sendMail"]]);
    expect(samplesOf("sendMail")).toEqual([
      "akan_queue_jobs waiting 3",
      "akan_queue_jobs delayed 1",
      "akan_queue_jobs running 0",
      "akan_queue_jobs failed 2",
      "akan_queue_oldest_waiting_seconds  1.5",
    ]);
  });

  test("no other replica reads it, as the gateway adds up what they show", async () => {
    let askedNum = 0;
    const queue = queueOf(async () => {
      askedNum += 1;
      return [];
    });
    gauges().start({ queue, names: ["sendMail"] }, 1);
    gauges().start({ queue, names: [] }, 0);
    gauges().start({ queue: queueOf(), names: ["sendMail"] }, 0);
    gauges().start({ queue: undefined, names: ["sendMail"] }, 0);
    await Bun.sleep(1);
    expect(askedNum).toBe(0);
  });

  test("keeps the last numbers and says once that a queue is away", async () => {
    let isAway = false;
    let refusedNum = 0;
    const queue = queueOf(async () => {
      if (isAway) {
        refusedNum += 1;
        throw new Error("Redis is away");
      }
      return [statsOf({ name: "sendAway", waiting: 7 })];
    });
    const interval = Object.getOwnPropertyDescriptor(QueueGauges, "everyMs");
    Object.defineProperty(QueueGauges, "everyMs", { value: 2, configurable: true });
    try {
      gauges().start({ queue, names: ["sendAway"] }, 0);
      await until(() => samplesOf("sendAway").length === 5);
      isAway = true;
      await until(() => refusedNum > 2);
    } finally {
      if (interval) Object.defineProperty(QueueGauges, "everyMs", interval);
    }
    expect(samplesOf("sendAway")[0]).toBe("akan_queue_jobs waiting 7");
    expect(warnings).toEqual(["The queue's metrics stand still until it answers again: Redis is away"]);
  });
});
