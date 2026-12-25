import { afterEach, describe, expect, jest, test } from "bun:test";
import { DevReplay } from "./devReplay";

afterEach(() => {
  jest.useRealTimers();
});

describe("DevReplay", () => {
  test("waits for nothing on a server the dev host has no build for", () => {
    expect(new DevReplay({}).taken).toBeNull();
  });

  test("takes the key out of the env, and lets go once ended", async () => {
    const env = { AKAN_DEV_AWAIT_REPLAY: "1" };
    const replay = new DevReplay(env);
    const { taken } = replay;
    expect(env).toEqual({} as never);

    replay.end();

    await taken;
    expect(replay.taken).toBeNull();
  });

  test("lets go by itself when the replay never comes", async () => {
    jest.useFakeTimers();
    const replay = new DevReplay({ AKAN_DEV_AWAIT_REPLAY: "1" });
    const { taken } = replay;
    jest.advanceTimersByTime(14_999);
    expect(replay.taken).not.toBeNull();

    jest.advanceTimersByTime(1);

    await taken;
    expect(replay.taken).toBeNull();
  });
});
