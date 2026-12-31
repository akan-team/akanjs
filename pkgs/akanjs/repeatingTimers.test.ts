import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

const root = import.meta.dir;
const outOfScope = /\.(test|bench|fixture|instance)\.tsx?$|^server\/(browser|devtools|hmr|web)\//;
const repeats = /\b(setInterval|Bun\.cron|LongTimer\.(every|after))\(/;
const isDetached = /\boutsideCallers\(\(\) => (setInterval|Bun\.cron|LongTimer)\b/;

/** How many a file sets as its caller runs, and why none of them runs on in a request or a transaction. */
const setByCallers: Record<string, [timers: number, why: string]> = {
  "server/akanApp.ts": [2, "the gateway's, which has no database"],
  "server/logging/logHub.ts": [1, "counts log lines"],
  "server/metrics/queueGauges.ts": [1, "set as the server starts"],
  "server/migration/migrationLock.ts": [1, "ends with the migration it holds the lock for"],
  "server/otlp/otlpBatcher.ts": [1, "sends spans, in a snapshot of its own"],
  "server/processMetricsCollector.ts": [2, "one set as the server starts, one measures the event loop"],
  "server/resolver/jobTrace.ts": [1, "ends with the job it is the deadline of"],
  "server/routing/wsCredentialExpiry.ts": [1, "set as a socket opens or renews, never in a transaction"],
  "server/shared/cachePolicy.ts": [1, "sweeps a map"],
  "server/tunnel/TunnelAgent.ts": [1, "a frame to the tunnel's gateway"],
  "service/predefinedAdaptor/redisLink.ts": [1, "counts how long Redis is silent"],
  "service/predefinedAdaptor/redisPulse.ts": [1, "a PING to Redis"],
  "service/predefinedAdaptor/schedule.adaptor.ts": [2, "end with the run they watch and renew the lease of"],
  "service/predefinedAdaptor/solidCache.adaptor.ts": [1, "set as the server starts"],
  "service/predefinedAdaptor/solidQueue.adaptor.ts": [3, "two set as the server starts, one ends with its job"],
  "service/predefinedAdaptor/sql/driver/postgresWatch.ts": [1, "asks on a connection of its own"],
  "signal/endpointIdempotency.ts": [1, "ends with the handler it renews the lease of"],
};

//? A timer runs in the context it was set in, for good: one set in a transaction that is undone has every statement of
//? it refused from then on.
test("a repeating timer of the server is set by `outsideCallers`, or is named here with why it need not be", () => {
  const found: Record<string, number> = {};
  for (const file of new Bun.Glob("{service,signal,server}/**/*.{ts,tsx}").scanSync({ cwd: root })) {
    const rel = file.replaceAll(path.sep, "/");
    if (outOfScope.test(rel)) continue;
    const lines = readFileSync(path.join(root, file), "utf8").split("\n");
    const timers = lines.filter((line) => repeats.test(line) && !isDetached.test(line)).length;
    if (timers) found[rel] = timers;
  }
  expect(found).toEqual(Object.fromEntries(Object.entries(setByCallers).map(([file, [timers]]) => [file, timers])));
});
