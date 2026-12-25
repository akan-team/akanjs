import { describe, expect, test } from "bun:test";
import { OpenRequests } from "./openRequests";

let ids = 0;
const callOf = (client: string | null, { madeFor = null as string | null, peer = client ?? undefined } = {}) => ({
  client,
  peer,
  traceId: `trace-${++ids}`,
  madeFor,
});

const taken = (open: OpenRequests, client: string | null, tries: number) => {
  const releases: (() => void)[] = [];
  for (let idx = 0; idx < tries; idx++) {
    const admission = open.admit(callOf(client));
    if (typeof admission === "function") releases.push(admission);
  }
  return releases;
};

describe("OpenRequests", () => {
  test("refuses past its limit, and takes the next once one is over", () => {
    const open = new OpenRequests({ limit: 3, perAddress: null });
    const releases = taken(open, "203.0.113.1", 5);
    expect([releases.length, open.count]).toEqual([3, 3]);
    expect(open.admit(callOf("203.0.113.2"))).toBe("limit");

    releases[0]?.();
    releases[0]?.();
    expect(open.count).toBe(2);
    expect(open.admit(callOf("203.0.113.2"))).toBeFunction();
  });

  test("gives one address half of the places, two a third each, and always has one left for another", () => {
    const open = new OpenRequests({ limit: 120, perAddress: "share" });
    const first = taken(open, "203.0.113.1", 200);
    expect(first.length).toBe(60);
    expect(open.admit(callOf("203.0.113.1"))).toBe("address");
    expect(taken(open, "203.0.113.2", 200).length).toBe(30);
    for (let caller = 3; caller <= 12; caller++) expect(open.admit(callOf(`203.0.113.${caller}`))).toBeFunction();

    for (const release of first) release();
    expect(open.count).toBe(40);
    expect(taken(open, "203.0.113.1", 200).length).toBe(40);
  });

  test("counts an IPv6 caller by its /64, and a caller nothing names not at all", () => {
    const open = new OpenRequests({ limit: 10, perAddress: "share" });
    const block = Array.from({ length: 8 }, (_, idx) => open.admit(callOf(`2001:db8:1:2::${idx + 1}`)));
    expect(block.filter((admission) => admission === "address")).toHaveLength(3);
    expect(open.admit(callOf("2001:db8:1:3::1"))).toBeFunction();
    expect(taken(open, null, 10).length).toBe(4);
  });

  test("takes a fixed number for each address, or none, from the env", () => {
    const env = { BUN_CONFIG_MAX_HTTP_REQUESTS: "65535", AKAN_MAX_OPEN_REQUESTS: "10" };
    const fixed = OpenRequests.fromEnv({ ...env, AKAN_MAX_OPEN_REQUESTS_PER_IP: "2" });
    const none = OpenRequests.fromEnv({ ...env, AKAN_MAX_OPEN_REQUESTS_PER_IP: "off" });
    expect([taken(fixed, "203.0.113.1", 20).length, taken(none, "203.0.113.1", 20).length]).toEqual([2, 10]);
  });

  test("takes the calls a page under way makes to its own server past the limit, to twice of it and from here only", () => {
    const open = new OpenRequests({ limit: 4, perAddress: "share" });
    const pages = ["203.0.113.1", "203.0.113.2", "203.0.113.3"].map((client) => callOf(client));
    const releases = pages.map((page) => open.admit(page));
    taken(open, null, 1);
    const madeFor = pages[0]?.traceId;
    if (!madeFor) throw new Error("no page");
    expect(open.admit(callOf("203.0.113.1"))).toBe("limit");
    expect(open.admit(callOf("203.0.113.1", { madeFor, peer: "10.0.0.5" }))).toBe("limit");
    expect(open.admit(callOf("203.0.113.1", { madeFor: "trace-unknown", peer: "127.0.0.1" }))).toBe("limit");

    const own = ["127.0.0.1", "::1", "::ffff:127.0.0.1", "127.0.0.1", "127.0.0.1"].map((peer) =>
      open.admit(callOf("203.0.113.1", { madeFor, peer })),
    );
    expect(own.map((admission) => typeof admission)).toEqual([
      "function",
      "function",
      "function",
      "function",
      "string",
    ]);

    const [page] = releases;
    if (typeof page === "function") page();
    expect(open.admit(callOf("203.0.113.1", { madeFor, peer: "127.0.0.1" }))).toBe("limit");
  });

  test("goes on taking a page's calls once one that carried the page's own id is over", () => {
    const open = new OpenRequests({ limit: 1, perAddress: null });
    const page = callOf("203.0.113.1");
    open.admit(page);
    const own = () => open.admit({ ...page, peer: "127.0.0.1", madeFor: page.traceId });
    const first = own();
    if (typeof first !== "function") throw new Error("no place");
    first();
    expect(own()).toBeFunction();
  });

  test("has a page's call to its own server wait for a place, and answers any other at once", async () => {
    const open = new OpenRequests({ limit: 1, perAddress: null });
    const page = callOf("203.0.113.1");
    const endPage = open.admit(page);
    const own = () => callOf("203.0.113.1", { madeFor: page.traceId, peer: "127.0.0.1" });
    const first = open.admit(own());
    if (typeof first !== "function" || typeof endPage !== "function") throw new Error("no place");

    expect(open.enter(callOf("203.0.113.2"), 1_000)).toBe("limit");
    expect(await open.enter(own(), 20)).toBe("limit");
    const waiting = [open.enter(own(), 1_000), open.enter(own(), 1_000)];
    await Bun.sleep(10);
    first();
    const second = await waiting[0];
    expect(open.count).toBe(2);
    if (typeof second !== "function") throw new Error("the first to wait got no place");
    second();
    expect(await waiting[1]).toBeFunction();
  });

  test("sizes itself by the memory there is, and by what Bun can hold where it was started without its cap raised", () => {
    const gib = 1024 ** 3;
    const raised = { BUN_CONFIG_MAX_HTTP_REQUESTS: "65535" };
    const limitOf = (memory: number, env: Record<string, string> = raised) => OpenRequests.fromEnv(env, memory).limit;
    expect([limitOf(gib / 4), limitOf(gib), limitOf(4 * gib), limitOf(64 * gib)]).toEqual([256, 512, 2048, 4096]);
    expect(limitOf(gib, { ...raised, AKAN_MAX_OPEN_REQUESTS: "9000" })).toBe(9000);
    expect(OpenRequests.fromEnv(raised, gib).shortfall).toBeNull();

    const low = OpenRequests.fromEnv({}, gib);
    expect(low.limit).toBe(120);
    expect(low.shortfall).toContain("holds 120 requests at once, not 512");
    expect(low.shortfall).toContain("BUN_CONFIG_MAX_HTTP_REQUESTS=65535");
  });
});
