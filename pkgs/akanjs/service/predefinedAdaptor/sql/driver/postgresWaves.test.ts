import { describe, expect, test } from "bun:test";
import { PostgresWaves } from "./postgresWaves";

/** A connection that answers in the order it was sent, `at` most a wave of them at a time. */
const connection = () => {
  const waves = new PostgresWaves();
  const sent: number[] = [];
  const unanswered: (() => void)[] = [];
  let most = 0;
  const ask = async (id: number) => {
    const turn = waves.enter();
    if (turn) await turn;
    sent.push(id);
    await new Promise<void>((resolve) => {
      most = Math.max(most, unanswered.push(resolve));
    });
    waves.leave();
  };
  const answer = async (count: number) => {
    for (const settle of unanswered.splice(0, count)) settle();
    await Bun.sleep(0);
  };
  return { waves, sent, ask, answer, unanswered, most: () => most };
};
const upTo = (count: number, from = 0) => Array.from({ length: count }, (_, idx) => from + idx);

describe("PostgresWaves", () => {
  test("sends a wave at once and the next once the whole of it is answered", async () => {
    const { ask, answer, sent, unanswered, most } = connection();
    const asked = Promise.all(upTo(250).map(ask));
    expect(sent).toEqual(upTo(100));
    await answer(99);
    expect(sent).toHaveLength(100);
    await answer(1);
    expect(sent).toEqual(upTo(200));
    while (unanswered.length) await answer(100);
    await asked;
    expect(sent).toEqual(upTo(250));
    expect(most()).toBe(100);
  });

  test("lets nobody who asks later overtake those let in who have yet to send", async () => {
    const waves = new PostgresWaves();
    for (const _ of upTo(PostgresWaves.size)) expect(waves.enter()).toBeNull();
    const waited = waves.enter();
    for (const _ of upTo(PostgresWaves.size)) waves.leave();
    const later = waves.enter();
    expect(later).not.toBeNull();
    await waited;
    waves.leave();
    await later;
    waves.leave();
    expect(waves.enter()).toBeNull();
  });

  test("tells when all that was asked before is sent", async () => {
    const { waves, ask, answer, sent, unanswered } = connection();
    await waves.allSent();
    const asked = upTo(150).map(ask);
    let isAllSent = false;
    const all = waves.allSent().then(() => {
      isAllSent = true;
      expect(sent).toHaveLength(150);
    });
    await Bun.sleep(0);
    expect(isAllSent).toBe(false);
    await answer(100);
    await all;
    while (unanswered.length) await answer(100);
    await Promise.all(asked);
  });
});
