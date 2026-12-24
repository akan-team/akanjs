import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import path from "node:path";
import { DocumentStores } from "./DocumentStores";
import type { SqlDocumentStore } from "./SqlDocumentStore";

const unhandled: unknown[] = [];
const collect = (reason: unknown) => void unhandled.push(reason);
beforeEach(() => {
  unhandled.length = 0;
  process.on("unhandledRejection", collect);
});
afterEach(() => {
  process.off("unhandledRejection", collect);
});

const storeOf = (ensured: Promise<void>) =>
  ({ ensure: () => ensured, close: async () => undefined }) as SqlDocumentStore;
const refused = async () => {
  await Bun.sleep(5);
  throw new Error("UNIQUE constraint failed: index 'user_email_unique'");
};

describe("a store whose table cannot be prepared", () => {
  test("fails the model that waits for it, and is no unhandled rejection beside that", async () => {
    const stores = new DocumentStores();
    const store = stores.of("user", () => storeOf(refused()));
    await expect(store.ensure()).rejects.toThrow("UNIQUE constraint failed");
    await stores.settle();
    await Bun.sleep(5);
    expect(unhandled).toEqual([]);
  });

  //? A real process: the runner's own `unhandledRejection` handler would fail the suite on the one this needs.
  test("is an unhandled rejection when nobody waits for it, or it would fail in silence", async () => {
    const script = `
      import { DocumentStores } from ${JSON.stringify(path.join(import.meta.dir, "DocumentStores.ts"))};
      process.on("unhandledRejection", (reason) => console.log("unhandled", reason.message));
      new DocumentStores().of("user", () => ({ ensure: async () => { throw new Error("index refused"); } }));
    `;
    const child = Bun.spawn([process.execPath, "-e", script], { stdout: "pipe", stderr: "pipe" });
    expect(await new Response(child.stdout).text()).toBe("unhandled index refused\n");
  });

  test("is waited for by the close, which takes a failure then as cut short", async () => {
    const stores = new DocumentStores();
    let finished = false;
    stores.of("user", () => storeOf(refused().finally(() => (finished = true))));
    await stores.settle();
    await Bun.sleep(5);
    expect(finished).toBe(true);
    expect(unhandled).toEqual([]);
  });
});
