import { outsideCall, type OutsideOutcome } from "akanjs/server";

import type { FcmPayload, FcmSender, FcmSendResponse } from "./fcmSender.helper";

export class FcmClient {
  //? FCM has not taken the push: no connection was made, or it was closed before this push had its turn.
  static readonly unsentCode = "app/unsent";
  //? The push had left when the line broke or fell silent, so FCM may have taken it.
  static readonly cutCode = "app/network-error";
  static readonly slowCode = "app/network-timeout";
  // One connection carries this many phones.
  static readonly batchSize = 500;
  static readonly retryDelaysMs = [500, 2_000, 5_000];
  static readonly retryAfterMaxMs = 60_000;
  //? FCM answers with one of these when the device has uninstalled the app or cleared its site data.
  static readonly goneCodes = ["messaging/registration-token-not-registered", "messaging/invalid-registration-token"];
  static readonly untakenCodes = ["messaging/internal-error", "messaging/server-unavailable", FcmClient.unsentCode];
  //? May come after FCM took the push. A second one of the same tag takes the first one's place in the tray.
  static readonly maybeTakenCodes: string[] = [FcmClient.cutCode, FcmClient.slowCode];
  readonly #retryDelaysMs: readonly number[];
  readonly #newestOf = new Map<string, symbol>();

  constructor({ retryDelaysMs = FcmClient.retryDelaysMs as readonly number[] } = {}) {
    this.#retryDelaysMs = retryDelaysMs;
  }

  async send(
    sender: Pick<FcmSender, "send">,
    tokens: string[],
    payload: FcmPayload,
    tag?: string,
  ): Promise<FcmSendResponse[]> {
    const mine = Symbol(tag);
    const slotOf = (token: string) => `${token}:${tag}`;
    //? A tray shows one notice of a tag: sent again late, the older one would take the newer one's place.
    const isNewest = (token: string) => !tag || this.#newestOf.get(slotOf(token)) === mine;
    if (tag) for (const token of tokens) this.#newestOf.set(slotOf(token), mine);
    try {
      const answerOf = new Map<string, FcmSendResponse>();
      const retryAfterMsOf = (token: string) => answerOf.get(token)?.error?.retryAfterMs ?? 0;
      let leftTokens = tokens;
      for (const delayMs of [0, ...this.#retryDelaysMs]) {
        if (delayMs) await Bun.sleep(Math.max(delayMs, ...leftTokens.map((token) => retryAfterMsOf(token))));
        const sentTokens = delayMs ? leftTokens.filter(isNewest) : leftTokens;
        if (!sentTokens.length) break;
        const responses = await outsideCall("fcm", async () => await sender.send(sentTokens, payload), {
          outcomeOfAnswer: FcmClient.#outcomeOf,
        });
        for (const [idx, token] of sentTokens.entries()) if (responses[idx]) answerOf.set(token, responses[idx]);
        leftTokens = sentTokens.filter((token) => FcmClient.isOwed(answerOf.get(token), tag));
      }
      return tokens.map((token) => answerOf.get(token) ?? { success: false, error: { code: "unanswered" } });
    } finally {
      if (tag) for (const token of tokens) if (isNewest(token)) this.#newestOf.delete(slotOf(token));
    }
  }

  //? A phone that is gone got its answer. FCM failed where no phone of the batch got one.
  static #outcomeOf(responses: FcmSendResponse[]): OutsideOutcome {
    if (responses.some(({ success, error }) => success || FcmClient.goneCodes.includes(error?.code ?? ""))) return "ok";
    return responses.every(({ error }) => error?.code === FcmClient.slowCode) ? "timeout" : "failed";
  }

  static isOwed(response: FcmSendResponse | undefined, tag?: string) {
    if (!response?.error) return false;
    const { code, retryAfterMs = 0 } = response.error;
    if (retryAfterMs > FcmClient.retryAfterMaxMs) return false;
    return FcmClient.untakenCodes.includes(code) || (!!tag && FcmClient.maybeTakenCodes.includes(code));
  }
}
