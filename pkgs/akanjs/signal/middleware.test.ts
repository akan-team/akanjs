import { describe, expect, spyOn, test } from "bun:test";
import { Logger } from "akanjs/common";
import { buildEndpoint } from "./endpointInfo";
import { Public } from "./guards";
import { Timeout } from "./middleware";
import type { SignalContext } from "./signalContext";

const contextOf = (timeout: number) =>
  ({
    key: "charge",
    endpointInfo: buildEndpoint.mutation(Boolean, { guards: [Public], timeout }).exec(() => true),
    adaptor: { logger: new Logger("Shop") },
    bodyReadTime: { ms: 0, pending: null },
  }) as unknown as SignalContext;

describe("Timeout", () => {
  test("waits for a deadline longer than a timer holds with one timer, not one a millisecond", async () => {
    const deadline = await new Timeout().use();
    const timers = spyOn(globalThis, "setTimeout");
    try {
      expect(await deadline(contextOf(30 * 24 * 60 * 60 * 1000), async () => await Bun.sleep(30))).toBeUndefined();
      expect(timers).toHaveBeenCalledTimes(1);
    } finally {
      timers.mockRestore();
    }
  });
});
