import { describe, expect, mock, test } from "bun:test";
import { joined } from "./joined";

type Policy = Parameters<Parameters<typeof joined>[0]>[0];

describe("joined", () => {
  test("resolves with what leaves the room, once the server has accepted it and not before", async () => {
    const leave = mock(() => undefined);
    const policies: Policy[] = [];
    let isIn = false;
    const joining = joined((given) => {
      policies.push(given);
      return leave;
    }).then((left) => {
      isIn = true;
      return left;
    });
    await Bun.sleep(5);
    expect(isIn).toBe(false);
    policies[0]?.onJoined?.();
    expect(await joining).toBe(leave);
    expect(leave).not.toHaveBeenCalled();
  });

  test("leaves the room and fails when the server refuses it or never answers", async () => {
    const leave = mock(() => undefined);
    const refused = joined((policy) => {
      policy.onRefused?.(new Error("too many rooms"));
      return leave;
    });
    await expect(refused).rejects.toThrow("too many rooms");
    await expect(joined(() => leave, 10)).rejects.toThrow("within 10ms");
    expect(leave).toHaveBeenCalledTimes(2);
  });
});
