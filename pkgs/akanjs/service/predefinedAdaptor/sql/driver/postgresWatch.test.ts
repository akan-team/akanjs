import { afterEach, describe, expect, jest, test } from "bun:test";
import { pass, useFakeClock } from "../../../../test/fakeClock.fixture";
import { PostgresWatch } from "./postgresWatch";

useFakeClock();

const watches: PostgresWatch[] = [];

const watching = (login: () => Promise<boolean>, timeoutMs = 150, onStep?: () => void) => {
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
    onStep,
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
    await pass(49);
    expect(seen).toMatchObject({ hangs: 0, logins: 0 });
    await pass(100);
    expect(seen).toMatchObject({ hangs: 0, logins: 1 });
    await pass(1);
    expect(seen).toMatchObject({ hangs: 1, logins: 1 });
  });

  test("lets a statement take as long as it takes while a login is answered", async () => {
    const { seen } = watching(async () => true);
    await pass(500);
    expect(seen).toMatchObject({ hangs: 0, logins: 10 });
  });

  test("asks nothing while statements are answered or none waits", async () => {
    const { seen, watch } = watching(never);
    for (let i = 0; i < 20; i++) {
      await pass(15);
      watch.heard();
    }
    seen.waiting = false;
    await pass(200);
    expect(seen).toMatchObject({ hangs: 0, logins: 0 });
  });

  test("does not take its own process standing still for Postgres hanging", async () => {
    jest.useRealTimers();
    try {
      const stood = Promise.withResolvers<void>();
      let steps = 0;
      const { seen } = watching(never, 150, () => {
        if (++steps === 1) Bun.sleepSync(400);
        else stood.resolve();
      });
      await stood.promise;
      expect(seen.hangs).toBe(0);
    } finally {
      jest.useFakeTimers();
    }
  });

  test("waits without end when told to", async () => {
    const { seen } = watching(never, 0);
    await pass(100);
    expect(seen).toMatchObject({ hangs: 0, logins: 0 });
  });
});
