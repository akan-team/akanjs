import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { LoopTurn } from "./loopTurn";
import { LoopClock } from "./loopTurn.fixture";

const hold = LoopClock.hold;

describe("LoopTurn", () => {
  beforeEach(async () => await LoopClock.start());
  afterEach(() => LoopClock.stop());

  test("asks nobody to wait while the loop goes round often enough", async () => {
    for (let round = 0; round < 5; round++) {
      expect(LoopTurn.before("read")).toBeNull();
      hold(19);
      await LoopClock.goRound();
    }
  });

  test("lets a read wait first, a write that follows it later, and an open transaction last", async () => {
    LoopTurn.before("read");
    hold(25);
    const read = LoopTurn.before("read");
    expect(read).not.toBeNull();
    expect(LoopTurn.before("write")).toBeNull();
    hold(30);
    const write = LoopTurn.before("write");
    expect(write).not.toBeNull();
    expect(LoopTurn.before("read", () => true)).toBeNull();
    hold(50);
    const transaction = LoopTurn.before("read", () => true);
    expect(transaction).not.toBeNull();
    await Promise.all([read, write, transaction]);
  });

  test("goes round with the timers and the sockets in between, whoever held the loop", async () => {
    const server = Bun.serve({
      port: 0,
      fetch: async (request) => {
        if (request.url.endsWith("/tiny")) return Response.json(chained);
        chained = 0;
        for (; !isAnswered && chained < 200_000; chained++) {
          hold(1);
          await LoopTurn.before("read");
        }
        return Response.json(chained);
      },
    });
    let chained = 0;
    let isAnswered = false;
    const chain = fetch(server.url);
    while (!chained) await Bun.sleep(1);
    const reached = Number(await (await fetch(`${server.url}tiny`)).text());
    isAnswered = true;
    expect(reached).toBeGreaterThan(0);
    expect(reached).toBeLessThan(200_000);
    expect(Number(await (await chain).text())).toBeGreaterThanOrEqual(reached);
    await server.stop(true);
  });

  test("lets those who waited go on in the order they came, each undisturbed until it waits again", async () => {
    LoopTurn.before("read");
    hold(25);
    const seen: string[] = [];
    const caller = async (name: string) => {
      await LoopTurn.before("read");
      for (let step = 0; step < 3; step++) {
        seen.push(name + step);
        await null;
      }
    };
    await Promise.all(["a", "b", "c"].map(caller));
    expect(seen).toEqual(["a0", "a1", "a2", "b0", "b1", "b2", "c0", "c1", "c2"]);
  });

  test("shares the loop between callers that go on and on, so a short one is not behind the whole of a long one", async () => {
    const steps = { long: 0, other: 0 };
    let isShortDone = false;
    const goOn = async (name: keyof typeof steps) => {
      for (; !isShortDone; steps[name]++) {
        hold(0.2);
        await LoopTurn.before("read");
      }
    };
    const long = [goOn("long"), goOn("other")];
    await LoopTurn.before("read");
    isShortDone = true;
    await Promise.all(long);
    expect(steps.other).toBeLessThan(40);
  });

  test("lets others in before an open transaction goes on, and the transaction however many they are", async () => {
    LoopTurn.before("read");
    hold(101);
    const seen: string[] = [];
    let isOver = false;
    const crowd = Array.from({ length: 3 }, async () => {
      while (!isOver) {
        await LoopTurn.before("read");
        seen.push("other");
        hold(6);
      }
    });
    await LoopTurn.before("read", () => true);
    seen.push("transaction");
    isOver = true;
    await Promise.all(crowd);
    expect(seen.indexOf("transaction")).toBeGreaterThan(0);
    expect(seen.indexOf("transaction")).toBeLessThan(6);
  });

  test.each([1, 2, 4].flatMap((readers) => [0.1, 1, 6, 25].map((ms) => [readers, ms] as const)))(
    "gives an open transaction its turn each time those before it had theirs: %i that read on and on, %d ms each",
    async (readers, ms) => {
      LoopTurn.before("read");
      hold(101);
      let isOver = false;
      let reads = 0;
      const crowd = Array.from({ length: readers }, async () => {
        for (; !isOver && reads < 5_000; reads++) {
          await LoopTurn.before("read");
          hold(ms);
        }
      });
      const readsBefore: number[] = [];
      for (let statement = 0; statement < 12; statement++) {
        //? A caller is called two rounds after it asked, so who goes first depends on the round each of them asked in.
        for (let round = 0; round < statement % 4; round++) await new Promise((resolve) => setImmediate(resolve));
        hold(101);
        const from = reads;
        await LoopTurn.before("read", () => true);
        readsBefore.push(reads - from);
      }
      isOver = true;
      await Promise.all(crowd);
      //? A reader goes on for 2 ms, or for one read that takes longer.
      expect(Math.max(...readsBefore)).toBeLessThanOrEqual(2 * readers * Math.ceil(2 / ms + 1));
    },
  );

  test("makes every statement of a test wait when asked to, and no statement of a server", async () => {
    const waitsUnder = async (env: Record<string, string>) => {
      const code = `import { LoopTurn } from ${JSON.stringify(import.meta.resolve("./loopTurn"))};
        const waits = [LoopTurn.before("read"), LoopTurn.before("write", () => true)].map((wait) => wait !== null);
        console.log(JSON.stringify(waits));`;
      const child = Bun.spawn([process.execPath, "-e", code], { env: { ...process.env, ...env }, stdout: "pipe" });
      return JSON.parse(await new Response(child.stdout).text());
    };
    expect(await waitsUnder({ NODE_ENV: "test", AKAN_TEST_INTERLEAVE: "1" })).toEqual([true, true]);
    expect(await waitsUnder({ NODE_ENV: "test", AKAN_TEST_INTERLEAVE: "" })).toEqual([false, false]);
    expect(await waitsUnder({ NODE_ENV: "production", AKAN_TEST_INTERLEAVE: "1" })).toEqual([false, false]);
  });

  test("maps a long list in pieces, and a short one at once", async () => {
    const items = Array.from({ length: 1000 }, (_, idx) => idx);
    const slowly = (item: number) => {
      hold(0.1);
      return item * 2;
    };
    let doubled: number[] = [];
    const rounds = await LoopClock.roundsDuring(async () => {
      doubled = await LoopTurn.map(items, slowly);
    });
    expect(doubled).toEqual(items.map((item) => item * 2));
    expect(rounds).toBeGreaterThan(1);
    expect(LoopTurn.map(items.slice(0, 30), (item) => item)).toEqual(items.slice(0, 30));
  });
});
