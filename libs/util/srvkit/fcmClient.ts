import { outsideCall, type OutsideOutcome } from "akanjs/server";
import type { BatchResponse, MulticastMessage } from "firebase-admin/messaging";

export interface FcmSendResponse {
  success: boolean;
  error?: { code: string; message?: string };
}

export interface FcmSender {
  sendEachForMulticast: (message: MulticastMessage) => Promise<Pick<BatchResponse, "responses">>;
}

export type FcmPayload = Omit<MulticastMessage, "tokens">;

export class FcmClient {
  // sendEachForMulticast rejects a batch larger than this.
  static readonly batchSize = 500;
  static readonly retryDelaysMs = [500, 2_000, 5_000];
  //? FCM answers with one of these when the device has uninstalled the app or cleared its site data.
  static readonly goneCodes = ["messaging/registration-token-not-registered", "messaging/invalid-registration-token"];
  static readonly slowCode = "app/network-timeout";
  //? FCM took nothing. The SDK sends a 503 again four times by itself, but never a 500.
  static readonly busyCode = "messaging/internal-error";
  //? The connection was never made or was closed on us; the SDK gives the whole batch up on either.
  static readonly unsentPattern = /ECONNREFUSED|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|GOAWAY|REFUSED_STREAM/;
  //? May come after FCM took the push. A second one of the same tag takes the first one's place in the tray.
  static readonly cutPattern = /ECONNRESET/;
  readonly #retryDelaysMs: readonly number[];
  readonly #newestOf = new Map<string, symbol>();

  constructor({ retryDelaysMs = FcmClient.retryDelaysMs as readonly number[] } = {}) {
    this.#retryDelaysMs = retryDelaysMs;
  }

  async send(sender: FcmSender, tokens: string[], payload: FcmPayload, tag?: string): Promise<FcmSendResponse[]> {
    const mine = Symbol(tag);
    const slotOf = (token: string) => `${token}:${tag}`;
    //? A tray shows one notice of a tag: sent again late, the older one would take the newer one's place.
    const isNewest = (token: string) => !tag || this.#newestOf.get(slotOf(token)) === mine;
    if (tag) for (const token of tokens) this.#newestOf.set(slotOf(token), mine);
    try {
      const answerOf = new Map<string, FcmSendResponse>();
      let leftTokens = tokens;
      for (const delayMs of [0, ...this.#retryDelaysMs]) {
        if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
        const sentTokens = delayMs ? leftTokens.filter(isNewest) : leftTokens;
        if (!sentTokens.length) break;
        const responses = await FcmClient.#ask(sender, sentTokens, payload);
        for (const [idx, token] of sentTokens.entries()) if (responses[idx]) answerOf.set(token, responses[idx]);
        leftTokens = sentTokens.filter((token) => FcmClient.isOwed(answerOf.get(token), tag));
      }
      return tokens.map((token) => answerOf.get(token) ?? { success: false, error: { code: "unanswered" } });
    } finally {
      if (tag) for (const token of tokens) if (isNewest(token)) this.#newestOf.delete(slotOf(token));
    }
  }

  static isOwed(response: FcmSendResponse | undefined, tag?: string) {
    if (!response?.error) return false;
    const { code, message = "" } = response.error;
    return (
      code === FcmClient.busyCode ||
      FcmClient.unsentPattern.test(message) ||
      (!!tag && FcmClient.cutPattern.test(message))
    );
  }

  //? A phone that is gone got its answer. FCM failed where no phone of the batch got one.
  static #outcomeOf(responses: FcmSendResponse[]): OutsideOutcome {
    if (responses.some(({ success, error }) => success || FcmClient.goneCodes.includes(error?.code ?? ""))) return "ok";
    return responses.every(({ error }) => error?.code === FcmClient.slowCode) ? "timeout" : "failed";
  }

  static async #ask(sender: FcmSender, tokens: string[], payload: FcmPayload): Promise<FcmSendResponse[]> {
    try {
      return await outsideCall(
        "fcm",
        async (): Promise<FcmSendResponse[]> => (await sender.sendEachForMulticast({ ...payload, tokens })).responses,
        {
          outcomeOfAnswer: FcmClient.#outcomeOf,
          outcomeOfError: (error) => ((error as { code?: string }).code === FcmClient.slowCode ? "timeout" : undefined),
        },
      );
    } catch (error) {
      const { code, message, pendingBatchResponse } = error as {
        code?: string;
        message?: string;
        pendingBatchResponse?: Promise<BatchResponse>;
      };
      //? A batch whose connection ended rejects as a whole and tells on the side what each phone was answered before that.
      const answered = await pendingBatchResponse?.catch(() => null);
      const lost = { success: false, error: { code: code ?? "unknown", message: message ?? String(error) } };
      return tokens.map((_, idx) => {
        const response = answered?.responses[idx];
        return response?.success || response?.error?.code.startsWith("messaging/") ? response : lost;
      });
    }
  }
}
