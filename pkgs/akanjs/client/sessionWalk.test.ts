import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { setTestEnv } from "../store/store.fixture";

setTestEnv("sessionWalk");
const { SessionWalker } = await import("./sessionWalk.fixture");
const { shrunkFrom, walkOf } = await import("./sessionWalkPlan.fixture");
type SessionWalk = ReturnType<typeof walkOf>;

const minute = 60_000;
const found: [string, SessionWalk][] = [
  [
    "a session that ended while its page stood open, and that the server renews with the next page",
    {
      kind: "cookie",
      renews: "server",
      lifeMs: 4 * minute,
      tabs: 1,
      opensAs: "ann",
      lags: [20],
      moves: [{ after: 12 * minute, tab: 0, does: "go" }],
    },
  ],
  [
    "the same beside a token that the page was handed at sign-in",
    {
      kind: "both",
      renews: "server",
      lifeMs: 10 * minute,
      tabs: 1,
      opensAs: null,
      lags: [2],
      moves: [
        { after: "rest", tab: 0, does: "signIn", as: "ann" },
        { after: 12 * minute, tab: 0, does: "go" },
      ],
    },
  ],
  [
    "a session that ended while there was no line, and that another tab renews",
    {
      kind: "cookie",
      renews: "page",
      lifeMs: 4 * minute,
      tabs: 2,
      opensAs: "ann",
      lags: [20],
      moves: [
        { after: "rest", tab: 0, does: "offline" },
        { after: 5 * minute, tab: 0, does: "go" },
      ],
    },
  ],
];

const runs = Math.min(Number(process.env.CSR_MODEL_RUNS ?? 150), 5_000);
const firstSeed = Number(process.env.CSR_MODEL_SEED ?? 1);

/**
 * Tabs of one browser, each with the real client, against a server and a network that only this file knows. A walk ends
 * with a new tab, and every other one has to be where that one is: who is signed in, whom its page was drawn for, whom
 * its calls are answered for, and which rooms it hears.
 */
describe("who is signed in, over the tabs, sockets and requests of a browser", () => {
  let walker: Awaited<ReturnType<typeof SessionWalker.start>>;
  beforeAll(async () => {
    walker = await SessionWalker.start();
  });
  afterAll(() => walker.stop());

  test.each(found)("%s", async (_, walk) => {
    expect(await walker.faultOf(walk)).toBeNull();
  });

  test(
    `${runs} random plans`,
    async () => {
      for (let seed = firstSeed; seed < firstSeed + runs; seed += 1) {
        const fault = await walker.faultOf(walkOf(seed));
        if (!fault) continue;
        const least = await shrunkFrom(walkOf(seed), async (walk) => !!(await walker.faultOf(walk)));
        expect(`seed ${seed}: ${fault}\n${JSON.stringify(least)}`).toBe("");
      }
    },
    5 * minute,
  );
});
