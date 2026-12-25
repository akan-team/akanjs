import { describe, expect, test } from "bun:test";
import { FcmClient } from "./fcmClient";
import { FcmSender, type FcmSendResponse } from "./fcmSender.helper";

const payload = { notification: { title: "New reply", body: "Mina answered" } };
const ok: FcmSendResponse = { success: true };
const failed = (code: string, retryAfterMs?: number): FcmSendResponse => ({
  success: false,
  error: { code, retryAfterMs },
});

const fcmStandIn = (answer: (tokens: string[], callIdx: number) => FcmSendResponse[]) => {
  const calls: string[][] = [];
  const sender: Pick<FcmSender, "send"> = {
    send: async (tokens) => {
      calls.push(tokens);
      return answer(tokens, calls.length - 1);
    },
  };
  return { sender, calls };
};

describe("FcmClient", () => {
  test("sends again only to the phones FCM failed for a moment", async () => {
    const { sender, calls } = fcmStandIn((tokens, callIdx) =>
      tokens.map((token) => {
        if (token === "gone") return failed("messaging/registration-token-not-registered");
        return token === "b" && callIdx < 2 ? failed(FcmClient.untakenCodes[callIdx] ?? "") : ok;
      }),
    );
    const client = new FcmClient({ retryDelaysMs: [1, 1, 1] });
    const responses = await client.send(sender, ["a", "b", "gone"], payload);
    expect(calls).toEqual([["a", "b", "gone"], ["b"], ["b"]]);
    expect(responses.map(({ success }) => success)).toEqual([true, true, false]);
  });

  test("sends the rest of a batch whose connection was closed under it, and nobody a second one", async () => {
    const { sender, calls } = fcmStandIn((tokens, callIdx) =>
      callIdx > 0 ? tokens.map(() => ok) : [ok, failed(FcmClient.unsentCode)],
    );
    const client = new FcmClient({ retryDelaysMs: [1] });
    expect((await client.send(sender, ["a", "b"], payload)).every(({ success }) => success)).toBe(true);
    expect(calls).toEqual([["a", "b"], ["b"]]);
  });

  test("a push that may have arrived goes again only under a tag, where the second takes the first one's place", async () => {
    for (const code of [FcmClient.cutCode, FcmClient.slowCode]) {
      const cut = () => fcmStandIn((tokens, callIdx) => tokens.map(() => (callIdx > 0 ? ok : failed(code))));
      const plain = cut();
      const [lost] = await new FcmClient({ retryDelaysMs: [1] }).send(plain.sender, ["a"], payload);
      expect([lost?.success, plain.calls]).toEqual([false, [["a"]]]);
      const tagged = cut();
      const [sent] = await new FcmClient({ retryDelaysMs: [1] }).send(tagged.sender, ["a"], payload, "channel:x");
      expect([sent?.success, tagged.calls]).toEqual([true, [["a"], ["a"]]]);
    }
  });

  test("gives up on what no second try changes, saying why", async () => {
    const { sender, calls } = fcmStandIn((tokens) => tokens.map(() => failed(FcmSender.refusedKeyCode)));
    const responses = await new FcmClient({ retryDelaysMs: [1, 1] }).send(sender, ["a"], payload);
    expect(responses).toMatchObject([{ success: false, error: { code: "app/invalid-credential" } }]);
    expect(calls).toHaveLength(1);
  });

  test("waits as long as FCM asks for, and gives up when that is over a minute", async () => {
    const asked = (retryAfterMs: number) =>
      fcmStandIn((tokens, callIdx) =>
        tokens.map(() => (callIdx > 0 ? ok : failed("messaging/server-unavailable", retryAfterMs))),
      );
    const soon = asked(80);
    const since = performance.now();
    const [sent] = await new FcmClient({ retryDelaysMs: [1] }).send(soon.sender, ["a"], payload);
    expect([sent?.success, performance.now() - since > 70]).toEqual([true, true]);
    const late = asked(61_000);
    const [lost] = await new FcmClient({ retryDelaysMs: [1] }).send(late.sender, ["a"], payload);
    expect([lost?.success, late.calls.length]).toEqual([false, 1]);
  });

  test("leaves a push that waits to go again where a newer one of its tag was sent meanwhile", async () => {
    const { sender, calls } = fcmStandIn((tokens, callIdx) =>
      tokens.map(() => (callIdx === 0 ? failed("messaging/internal-error") : ok)),
    );
    const client = new FcmClient({ retryDelaysMs: [40] });
    const older = client.send(sender, ["a", "b"], payload, "channel:x");
    await Bun.sleep(5);
    await client.send(sender, ["a"], payload, "channel:x");
    expect((await older).map(({ success }) => success)).toEqual([false, true]);
    expect(calls).toEqual([["a", "b"], ["a"], ["b"]]);
  });
});
