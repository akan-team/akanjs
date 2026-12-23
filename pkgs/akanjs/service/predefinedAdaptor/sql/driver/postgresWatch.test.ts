import { afterEach, describe, expect, test } from "bun:test";
import { PostgresWatch } from "./postgresWatch";

const watches: PostgresWatch[] = [];

const watching = (login: () => Promise<boolean>, timeoutMs = 150) => {
  const seen = { hangs: 0, logins: 0, waiting: true };
  const watch = new PostgresWatch({
    timeoutMs,
    login: async () => {
      seen.logins++;
      return await login();
    },
    waiting: () => seen.waiting,
    onHang: () => {
      seen.hangs++;
    },
  });
  watches.push(watch);
  watch.start();
  return { seen, watch };
};

const never = async () => await new Promise<never>(() => undefined);

describe("PostgresWatch", () => {
  afterEach(() => {
    for (const watch of watches.splice(0)) watch.stop();
  });

  test("calls it a hang when neither a statement nor a login is answered", async () => {
    const { seen } = watching(never);
    await Bun.sleep(90);
    expect(seen).toMatchObject({ hangs: 0, logins: 1 });
    await Bun.sleep(150);
    expect(seen).toMatchObject({ hangs: 1, logins: 1 });
  });

  test("lets a statement take as long as it takes while a login is answered", async () => {
    const { seen } = watching(async () => true);
    await Bun.sleep(500);
    expect(seen.hangs).toBe(0);
    expect(seen.logins).toBeGreaterThan(3);
  });

  test("asks nothing while statements are answered or none waits", async () => {
    const { seen, watch } = watching(never);
    for (let i = 0; i < 20; i++) {
      await Bun.sleep(15);
      watch.heard();
    }
    seen.waiting = false;
    await Bun.sleep(200);
    expect(seen).toMatchObject({ hangs: 0, logins: 0 });
  });

  test("does not take its own process standing still for Postgres hanging", async () => {
    const { seen, watch } = watching(never);
    await Bun.sleep(20);
    Bun.sleepSync(400);
    await Bun.sleep(1);
    watch.heard();
    expect(seen.hangs).toBe(0);
  });

  test("waits without end when told to", async () => {
    const { seen } = watching(never, 0);
    await Bun.sleep(100);
    expect(seen).toMatchObject({ hangs: 0, logins: 0 });
  });
});
