import { beforeAll, describe, expect, it } from "bun:test";
import { getOrSetupSignalTestFetch, joined, until } from "akanjs/test";

import type { fetch as minimalFetch } from "../useServer";

describe("Minimal Signal", () => {
  let fetch: typeof minimalFetch;

  beforeAll(async () => {
    fetch = await getOrSetupSignalTestFetch<typeof minimalFetch>();
  });

  it("hears a room's publish on the test fetch itself, with no clone and no connect call", async () => {
    const heard: unknown[] = [];
    const stop = await joined((policy) =>
      fetch.subscribeBenchFanout("signal-test-room", (data) => void heard.push(data), policy),
    );
    fetch.benchPublish("signal-test-room", 1, Date.now());
    await until(() => heard.length > 0);
    stop();
    expect(heard).toHaveLength(1);
  });
});
