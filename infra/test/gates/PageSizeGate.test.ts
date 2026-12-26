import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { GrowthNotes } from "../growth/GrowthNotes";
import { PageSizeGate } from "./PageSizeGate";

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

const measuredOf = async (shared: number, own: { [route: string]: number }) => {
  const root = await mkdtemp(path.join(tmpdir(), "page-size-"));
  roots.push(root);
  const files = [shared, ...Object.values(own)].map((servedBytes, idx) => ({ file: `${idx}.js`, servedBytes }));
  const routes = Object.fromEntries(Object.keys(own).map((route, idx) => [route, [0, idx + 1]]));
  const report = { app: "shop", files, routes, opened: { "/:lang": [1] } };
  await Bun.write(path.join(root, "apps/shop/.akan/cache/route-files.json"), JSON.stringify(report));
  return await new PageSizeGate(root, ["shop"]).measure();
};

describe("page size gate", () => {
  const gate = new PageSizeGate("", ["shop"]);
  const over = (rows: ReturnType<PageSizeGate["check"]>) =>
    rows.filter(({ value, limit }) => limit !== null && value > limit);

  test("holds every page against the same page of the base, and records an app's middle and largest alone", async () => {
    const before = await measuredOf(200_000, { "/:lang": 1_000, "/:lang/cart": 2_000, "/:lang/pay": 90_000 });
    expect(gate.toRecord(before)).toEqual({
      "shop page files (median)": 2,
      "shop page files (most)": 2,
      "shop page JS (median)": 202_000,
      "shop page JS (most)": 290_000,
      "shop page opens (median)": 0,
      "shop page opens (most)": 1_000,
    });
    const after = await measuredOf(200_000, { "/:lang": 1_000, "/:lang/cart": 9_000, "/:lang/pay": 90_000 });
    const base = { measured: before, notes: new GrowthNotes() };
    expect(over(gate.check(after, { base }))).toMatchObject([
      { metric: "shop page JS (median)", baseline: 202_000 },
      { metric: "shop /:lang/cart", value: 209_000, baseline: 202_000, limit: 206_096 },
    ]);
    const notes = GrowthNotes.parse("feat: a cart\n\nGrows: shop pages by 7 KB: the cart is a live one");
    expect(over(gate.check(after, { base: { measured: before, notes } }))).toEqual([]);
  });

  test("asks one line for the growth all pages share, and holds a new page against the largest", async () => {
    const own = Object.fromEntries(Array.from({ length: 8 }, (_, idx) => [`/:lang/p${idx}`, 1_000]));
    const base = { measured: await measuredOf(200_000, own), notes: new GrowthNotes() };
    const rows = over(gate.check(await measuredOf(205_000, own), { base })).filter(({ metric }) => /\//.test(metric));
    expect(rows).toHaveLength(5);
    expect(new Set(rows.map(({ grows }) => grows))).toEqual(new Set(["shop pages"]));
    expect(rows.at(-1)?.note).toBe("and 3 more");
    const added = async (bytes: number) =>
      over(gate.check(await measuredOf(200_000, { ...own, "/:lang/new": bytes }), { base }));
    expect(await added(5_000)).toEqual([]);
    expect((await added(5_200)).map(({ metric }) => metric)).toContain("shop /:lang/new");
  });

  test("names the app that has no build", async () => {
    await expect(new PageSizeGate("/nowhere", ["shop"]).measure()).rejects.toThrow("akan build shop");
  });
});
