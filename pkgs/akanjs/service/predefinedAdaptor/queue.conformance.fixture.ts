import path from "node:path";
import type { Redis } from "ioredis";
import { ConformanceEnv } from "../../test/conformance";
import { BullQueue } from "./queue.adaptor";
import { RedisLink } from "./redisLink";
import { SolidQueue } from "./solidQueue.adaptor";
import { getSolidConfig } from "./solidSqlite";

export type QueueKind = "solid" | "bull";

/** One place both instances of a test meet: a SQLite file for Solid, a key prefix on the shared Redis for bullmq. */
export const newBackend = async (kind: QueueKind) => {
  if (kind === "solid") {
    const { dir, remove } = await ConformanceEnv.tempDir("akan-queue");
    return { location: path.join(dir, "queue.db"), remove };
  }
  return {
    location: ConformanceEnv.uniqueName("queue-conformance").replaceAll("_", "-"),
    remove: async () => undefined,
  };
};

export interface OpenedQueue {
  queue: SolidQueue | BullQueue;
  /** What the queue logged above `verbose`, each with its level in front. */
  lines: string[];
  close: () => Promise<void>;
}

const listeningLogger = (lines: string[]) => ({
  error: (message: string) => void lines.push(`error ${message}`),
  warn: (message: string) => void lines.push(`warn ${message}`),
  verbose: () => undefined,
});

export const openQueue = async (
  kind: QueueKind,
  location: string,
  { leaseMs = 30_000 }: { leaseMs?: number } = {},
): Promise<OpenedQueue> => {
  const lines: string[] = [];
  const logger = listeningLogger(lines);
  if (kind === "solid") {
    const queue = new SolidQueue();
    Object.assign(queue, {
      config: getSolidConfig({
        solid: { filePath: location, queuePollIntervalMs: 20, cleanupIntervalMs: 60_000, queueLeaseMs: leaseMs },
      }),
      queueName: "queue-conformance",
      workerId: ConformanceEnv.uniqueName("worker"),
      logger,
    });
    await queue.onInit();
    return { queue, lines, close: async () => await queue.onDestroy() };
  }
  const { Redis } = await import("ioredis");
  const client: Redis = new Redis(ConformanceEnv.url("redis") as string, { lazyConnect: true });
  await client.connect();
  const queue = new BullQueue();
  Object.assign(queue, { redis: client, link: new RedisLink(client, queue.logger), prefix: location, leaseMs, logger });
  await queue.onInit();
  return {
    queue,
    lines,
    close: async () => {
      await queue.onDestroy();
      client.disconnect();
    },
  };
};
