import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, renameSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DesktopContext } from "../../../packages/desktop/src/plugin.ts";
import { createDesktopAccount } from "../src/desktop.ts";
import { hearsAccount, keepsForAccount } from "../src/desktopAccount.ts";
import type { AccountMark } from "../src/index.ts";

const start = (dir = mkdtempSync(join(tmpdir(), "akan-account-"))) => {
  const ctx = { dev: false, appLocalDataDir: dir } as unknown as DesktopContext;
  const plugin = createDesktopAccount();
  void plugin.setup?.(ctx);
  const set = async (mark: AccountMark) => await plugin.methods.set?.(mark, ctx);
  return { dir, set, left: async () => (await plugin.methods.left?.(undefined, ctx))?.left };
};

/** Something kept from here on, and how often it was to be deleted. */
const keep = (kind: string, count: number) => {
  const kept = { count, forgotten: 0 };
  const leave = keepsForAccount({
    left: () => ({ [kind]: kept.count }),
    forget: () => void Object.assign(kept, { count: 0, forgotten: kept.forgotten + 1 }),
  });
  return { kept, [Symbol.dispose]: leave };
};

describe("what waits on a computer for the person signed in", () => {
  test("goes when they sign out or somebody else signs in", async () => {
    using push = keep("push", 2);
    const { set } = start();
    await set({ account: "ann" });
    await set({ account: "ann" });
    expect(push.kept.forgotten).toBe(0);
    await set({ account: "ben" });
    expect(push.kept.forgotten).toBe(1);
    await set({ account: null, signedOut: true });
    expect(push.kept.forgotten).toBe(2);
    await set({ account: null, signedOut: true });
    expect(push.kept.forgotten).toBe(2);
  });

  test("waits over a session that ended by itself and a restart, for the same person alone", async () => {
    using push = keep("push", 2);
    const first = start();
    await first.set({ account: "ann" });
    await first.set({ account: null });
    const second = start(first.dir);
    await second.set({ account: "ann" });
    expect(push.kept.forgotten).toBe(0);
    await second.set({ account: null });
    await start(first.dir).set({ account: "ben" });
    expect(push.kept.forgotten).toBe(1);
  });

  test("goes at the next sign-in when one of them could not be deleted, or the new owner not be written", async () => {
    using push = keep("push", 2);
    const { dir, set } = start();
    await set({ account: "ann" });
    const full = keepsForAccount({
      left: () => ({}),
      forget: () => {
        throw new Error("the disk is full");
      },
    });
    using track = keep("positions", 3);
    await expect(set({ account: "ben" })).rejects.toThrow("the disk is full");
    expect([push.kept.count, track.kept.count]).toEqual([0, 0]);
    full();
    await start(dir).set({ account: "ben" });
    expect([push.kept.forgotten, track.kept.forgotten]).toEqual([2, 2]);

    renameSync(dir, `${dir}-gone`);
    await expect(set({ account: "ben" })).rejects.toThrow("ENOENT");
    renameSync(`${dir}-gone`, dir);
    await set({ account: "ben" });
    expect(JSON.parse(readFileSync(join(dir, "account.json"), "utf8"))).toEqual({ owner: "ben" });
  });

  test("goes to whoever signs in next when it came while nobody was", async () => {
    using push = keep("push", 2);
    const { set } = start();
    await set({ account: null });
    await set({ account: "ann" });
    expect(push.kept.forgotten).toBe(0);
  });

  test("a plugin that keeps things for each person hears who it is, the same one again and nobody too", async () => {
    const heard: (string | null)[] = [];
    hearsAccount("test", (account) => heard.push(account));
    const { set } = start();
    await set({ account: "ann" });
    await set({ account: "ann" });
    await set({ account: null });
    await set({ account: "ben" });
    await set({ account: "", signedOut: true });
    hearsAccount("test", () => undefined);
    await set({ account: "ann" });
    expect(heard).toEqual(["ann", "ann", null, "ben", null]);
  });

  test("is counted by kind, what there is none of left out", async () => {
    using _push = keep("push", 2);
    using _place = keep("place", 0);
    using _transfer = keep("transfer", 1);
    expect(await start().left()).toEqual({ push: 2, transfer: 1 });
  });
});
