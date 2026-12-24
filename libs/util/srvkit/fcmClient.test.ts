import { describe, expect, test } from "bun:test";
import type { BatchResponse, SendResponse } from "firebase-admin/messaging";

import { FcmClient, type FcmSender } from "./fcmClient";

const payload = { notification: { title: "New reply", body: "Mina answered" } };
const ok = { success: true, messageId: "m" } as SendResponse;
const failed = (code: string, message = code) => ({ success: false, error: { code, message } }) as SendResponse;

const fcmStandIn = (answer: (tokens: string[], callIdx: number) => SendResponse[]) => {
  const calls: string[][] = [];
  const sender: FcmSender = {
    sendEachForMulticast: async ({ tokens }) => {
      calls.push(tokens);
      return { responses: answer(tokens, calls.length - 1) };
    },
  };
  return { sender, calls };
};
const sessionError = (message: string, responses: SendResponse[] = []) =>
  Object.assign(new Error(message), {
    code: "app/network-error",
    pendingBatchResponse: Promise.resolve({ responses } as unknown as BatchResponse),
  });

describe("FcmClient", () => {
  test("sends again only to the phones FCM failed for a moment", async () => {
    const { sender, calls } = fcmStandIn((tokens, callIdx) =>
      tokens.map((token) => {
        if (token === "gone") return failed("messaging/registration-token-not-registered");
        return token === "b" && callIdx < 2 ? failed("messaging/internal-error") : ok;
      }),
    );
    const client = new FcmClient({ retryDelaysMs: [1, 1, 1] });
    const responses = await client.send(sender, ["a", "b", "gone"], payload);
    expect(calls).toEqual([["a", "b", "gone"], ["b"], ["b"]]);
    expect(responses.map(({ success }) => success)).toEqual([true, true, false]);
  });

  test("sends the rest of a batch whose connection was closed under it, and nobody a second one", async () => {
    const { sender, calls } = fcmStandIn((tokens, callIdx) => {
      if (callIdx > 0) return tokens.map(() => ok);
      throw sessionError("Error while making requests: GOAWAY", [ok, failed("app/network-error")]);
    });
    const client = new FcmClient({ retryDelaysMs: [1] });
    expect((await client.send(sender, ["a", "b"], payload)).every(({ success }) => success)).toBe(true);
    expect(calls).toEqual([["a", "b"], ["b"]]);
  });

  test("a push that may have arrived goes again only under a tag, where the second takes the first one's place", async () => {
    const cut = () =>
      fcmStandIn((tokens, callIdx) => {
        if (callIdx > 0) return tokens.map(() => ok);
        throw sessionError("Error while making requests: read ECONNRESET");
      });
    const plain = cut();
    const [lost] = await new FcmClient({ retryDelaysMs: [1] }).send(plain.sender, ["a"], payload);
    expect([lost?.success, plain.calls]).toEqual([false, [["a"]]]);
    const tagged = cut();
    const [sent] = await new FcmClient({ retryDelaysMs: [1] }).send(tagged.sender, ["a"], payload, "channel:x");
    expect([sent?.success, tagged.calls]).toEqual([true, [["a"], ["a"]]]);
  });

  test("gives up on what no second try changes, saying why", async () => {
    const { sender, calls } = fcmStandIn(() => {
      throw Object.assign(new Error("Failed to parse the private key"), { code: "app/invalid-credential" });
    });
    const responses = await new FcmClient({ retryDelaysMs: [1, 1] }).send(sender, ["a"], payload);
    expect(responses).toMatchObject([{ success: false, error: { code: "app/invalid-credential" } }]);
    expect(calls).toHaveLength(1);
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
