import { type Dayjs, dayjs } from "akanjs/base";
import { hasErrKey, isUnreachable } from "akanjs/common";

interface PhoneCodeStore {
  get(): { phoneCodeAt: Dayjs | null };
  set(state: { phoneCode?: string; phoneCodeAt: Dayjs | null }): void;
}

// A resend within 20 seconds of the last code is dropped, which also absorbs a double tap on the send button.
const resendCooldownSec = 20;

export class PhoneCodeSend {
  static isCoolingDown(phoneCodeAt: Dayjs | null) {
    return dayjs().diff(phoneCodeAt ?? 0, "second") < resendCooldownSec;
  }
  //? A 4xx comes before the text service is asked; a failure of the server may come after.
  static textAfter(error: unknown): "none" | "maybe" | "answerLost" {
    if (hasErrKey(error, ["util.error.textNotSent", "base.error.tooManyRequests"])) return "none";
    if (isUnreachable(error)) return "answerLost";
    return ((error as { statusCode?: number }).statusCode ?? 500) < 500 ? "none" : "maybe";
  }
  //? Counted as sent before the answer, against a double tap; a refused one must not hold back the next press.
  static async run<T>(store: PhoneCodeStore, send: () => Promise<T>) {
    const { phoneCodeAt } = store.get();
    const sentAt = dayjs();
    store.set({ phoneCode: "", phoneCodeAt: sentAt });
    try {
      return await send();
    } catch (error) {
      const text = PhoneCodeSend.textAfter(error);
      const isLatest = !!store.get().phoneCodeAt?.isSame(sentAt);
      if (isLatest && text === "none") store.set({ phoneCodeAt });
      if (isLatest && text === "answerLost") store.set({ phoneCodeAt: sentAt.subtract(resendCooldownSec, "second") });
      throw error;
    }
  }
}
