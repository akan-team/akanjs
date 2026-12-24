import { afterEach, describe, expect, test } from "bun:test";
import { SelfSeen } from "./selfSeen";

afterEach(() => {
  SelfSeen.use(null);
});

describe("SelfSeen", () => {
  test("records a user once per quiet window, each user apart", async () => {
    const seen: string[] = [];
    SelfSeen.use(async (userId) => {
      seen.push(userId);
    });
    const at = Date.now();
    SelfSeen.note("a", at);
    SelfSeen.note("a", at + SelfSeen.quietMs - 1);
    SelfSeen.note("b", at + 1);
    SelfSeen.note("a", at + SelfSeen.quietMs);
    await Bun.sleep(0);
    expect(seen).toEqual(["a", "b", "a"]);
  });

  test("does nothing without a recorder, and a failed record neither throws nor holds up the next user", async () => {
    expect(() => SelfSeen.note("a")).not.toThrow();
    const seen: string[] = [];
    SelfSeen.use(async (userId) => {
      if (userId === "a") throw new Error("database unreachable");
      seen.push(userId);
    });
    expect(() => SelfSeen.note("a")).not.toThrow();
    SelfSeen.note("b");
    await Bun.sleep(0);
    expect(seen).toEqual(["b"]);
  });
});
