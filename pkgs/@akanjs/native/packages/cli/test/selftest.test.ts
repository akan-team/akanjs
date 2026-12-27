import { afterAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { createChecks } from "../../../examples/sample/src/selftest-limits.ts";
import { selftestLog } from "../src/lib/selftest-report.ts";

const kept = new Map<string, string>();
const page = globalThis as { localStorage?: unknown };
const before = page.localStorage;
page.localStorage = {
  getItem: (key: string) => kept.get(key) ?? null,
  setItem: (key: string, value: string) => void kept.set(key, value),
  removeItem: (key: string) => void kept.delete(key),
};
let log = selftestLog("linux");
const printed = spyOn(console, "info").mockImplementation((line: string) => void log.read(`[page info] ${line}`));
beforeEach(() => {
  kept.clear();
  log = selftestLog("linux");
});
afterAll(() => {
  printed.mockRestore();
  page.localStorage = before;
});

const limits = { check: 20, page: 30 };
const never = () => new Promise<never>(() => {});

/** The host of one run of the app: how many of its pages ended, and when it is to end the next. */
function createHost() {
  const host = { ended: 0, armed: [] as (number | null)[] };
  const call = async (method: string, args?: unknown) => {
    if (method === "gone") return { count: host.ended };
    host.armed.push((args as { after: number | null }).after);
  };
  return { host, call };
}

describe("a check of the self-test that does not end", () => {
  test("fails by name with what it waited for, and the next ones run", async () => {
    const { host, call } = createHost();
    const { check, results, finish } = await createChecks(call, { send: never }, limits);
    await check("quick", () => "done");
    await check("camera", async (step) => {
      step("getUserMedia's answer");
      await never();
    });
    await check("next", () => {});
    await finish();
    expect(results).toEqual([
      { name: "quick", ok: true, detail: "done" },
      { name: "camera", ok: false, detail: "did not end within 0 s, waiting for: getUserMedia's answer" },
      { name: "next", ok: true, detail: undefined },
    ]);
    expect(host.armed).toEqual([30, 30, 30, null]);
    expect(kept.size).toBe(0);
  });

  test("names the native calls that had no answer", async () => {
    const answers = new Map([["share.open", Promise.resolve({ ok: true })]]);
    const transport = {
      send: (request: object) => {
        const { plugin, method } = request as { plugin: string; method: string };
        return (answers.get(`${plugin}.${method}`) ?? never()) as Promise<unknown>;
      },
    };
    const { check, results } = await createChecks(createHost().call, transport, limits);
    await check("one it gives up", () => void transport.send({ plugin: "dialog", method: "confirm" }));
    await check("two calls", async () => {
      await transport.send({ plugin: "share", method: "open" });
      await transport.send({ plugin: "printer", method: "print" });
    });
    expect(results[1]?.detail).toBe("did not end within 0 s, waiting for: printer.print");
  });

  test("in a page that stands still fails in the page loaded after it, which goes on from there", async () => {
    const { host, call } = createHost();
    const first = await createChecks(call, null, { ...limits, check: 60_000 });
    await first.check("before", () => "ran in the first page");
    void first.check("camera", (step) => {
      step("the video's first picture (play)");
      return never();
    });
    await Bun.sleep(limits.page + 1);
    host.ended = 1;

    const ran: string[] = [];
    const second = await createChecks(call, null, limits);
    expect(second.isDone("before")).toBe(true);
    for (const name of ["before", "camera", "after"]) await second.check(name, () => void ran.push(name));
    expect(ran).toEqual(["after"]);
    expect(second.results).toEqual([
      { name: "before", ok: true, detail: "ran in the first page" },
      {
        name: "camera",
        ok: false,
        detail: "the page stood still for 0 s and was ended, at: the video's first picture (play)",
      },
      { name: "after", ok: true, detail: undefined },
    ]);
  });

  test("leaves no trace in the next run of the app", async () => {
    const { check } = await createChecks(createHost().call, null, { ...limits, check: 60_000 });
    void check("camera", never);
    const next = await createChecks(createHost().call, null, limits);
    expect(next.results).toEqual([]);
    expect(next.isDone("camera")).toBe(false);
  });
});

describe("an app that gives no report", () => {
  test("is told of by the checks that ended and the one that did not", async () => {
    const { check } = await createChecks(createHost().call, null, { ...limits, check: 60_000 });
    await check("boot", () => "linux");
    await check("clipboard", () => {
      throw new Error("nothing on it: 한글");
    });
    void check("camera", never);
    await Bun.sleep(1);
    expect(log.report()).toBeNull();
    expect(log.unfinished("timeout")).toEqual({
      pass: false,
      platform: "linux",
      results: [
        { name: "boot", ok: true, detail: "linux" },
        { name: "clipboard", ok: false, detail: "nothing on it: 한글" },
        { name: "camera", ok: false, detail: "had not ended when the time was up" },
      ],
    });
  });

  test("a check done again after the page loaded again counts once, with its last result", () => {
    for (const ok of [false, true]) {
      log.read("[page info] selftest: boot");
      log.read(`[page info] AKAN_NATIVE_SELFTEST_CHECK ${JSON.stringify({ name: "boot", ok })}`);
    }
    expect(log.unfinished("exited").results).toEqual([{ name: "boot", ok: true }]);
  });

  test("a report in parts is put together, in whatever order they come", () => {
    const report = { pass: true, platform: "linux", results: [{ name: "boot", ok: true }] };
    const encoded = Buffer.from(JSON.stringify(report)).toString("base64");
    expect(log.read(`x AKAN_NATIVE_SELFTEST_PART 2/2 ${encoded.slice(40)}`)).toBe(true);
    expect(log.report()).toBeNull();
    expect(log.read(`x AKAN_NATIVE_SELFTEST_PART 1/2 ${encoded.slice(0, 40)}`)).toBe(true);
    expect(log.report()).toEqual(report);
  });
});
