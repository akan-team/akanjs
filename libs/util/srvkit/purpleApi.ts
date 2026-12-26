import { createHmac, randomBytes } from "node:crypto";
import { outsideCall } from "akanjs/server";
import { adapt } from "akanjs/service";
import { Err } from "../lib/dict";
import type { ModulesOptions } from "../lib/option";
import { PreviewMode } from "./previewMode";
import { SignalTestHarness } from "./signalTestHarness";

export interface PurpleApiOptions {
  phone: string;
  apiKey: string;
  apiSecret: string;
}
interface SolapiAnswer {
  errorCode?: string;
  errorMessage?: string;
  failedMessageList?: { statusCode?: string; statusMessage?: string }[];
}
export class PurpleApi extends adapt("purpleApi", ({ env }) => ({
  options: env((options: ModulesOptions) => options.message),
})) {
  static readonly #sendUrl = "https://api.solapi.com/messages/v4/send-many/detail";
  static readonly #timeoutMs = 20_000;
  static readonly #unreachedCodes = ["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH"];

  get configured() {
    return !!this.options;
  }
  #requireOptions(): PurpleApiOptions {
    if (!this.options) throw new Err("util.error.adaptorNotConfigured", { adaptor: "PurpleApi", option: "message" });
    return this.options;
  }
  #authorization() {
    const { apiKey, apiSecret } = this.#requireOptions();
    const date = new Date().toISOString();
    const salt = randomBytes(16).toString("hex");
    const signature = createHmac("sha256", apiSecret).update(`${date}${salt}`).digest("hex");
    return `HMAC-SHA256 apiKey=${apiKey}, date=${date}, salt=${salt}, signature=${signature}`;
  }
  #failed(key: "util.error.textNotSent" | "util.error.textUnanswered", to: string, why: string, cause?: unknown) {
    this.logger.error(`send to ***${to.slice(-4)}: ${why}`);
    return Object.assign(new Err(key, undefined, { statusCode: 500 }), { cause });
  }
  //? Asked once and never again: a text whose answer was lost may be on its way. The provider's own SDK waits without a
  //? limit and sends the text up to three times more when the connection breaks.
  async #ask(message: { from: string; to: string; text: string }, at?: Date) {
    const body = JSON.stringify({ messages: [message], ...(at ? { scheduledDate: at.toISOString() } : {}) });
    const headers = { "Content-Type": "application/json", Authorization: this.#authorization() };
    let response: Response;
    try {
      const signal = AbortSignal.timeout(PurpleApi.#timeoutMs);
      response = await fetch(PurpleApi.#sendUrl, { method: "POST", headers, body, signal });
      if (response.ok) return ((await response.json()) ?? {}) as SolapiAnswer;
    } catch (error) {
      const { code, message: why } = error as { code?: unknown; message?: string };
      if (PurpleApi.#unreachedCodes.includes(String(code)))
        throw this.#failed("util.error.textNotSent", message.to, `the provider was not reached: ${why}`, error);
      throw this.#failed("util.error.textUnanswered", message.to, `it may or may not have gone: ${why}`, error);
    }
    const { status } = response;
    if (status >= 500)
      throw this.#failed("util.error.textUnanswered", message.to, `it may or may not have gone: answered ${status}`);
    const { errorCode = "", errorMessage = "" } = ((await response.json().catch(() => null)) ?? {}) as SolapiAnswer;
    return { failedMessageList: [{ statusCode: `${status} ${errorCode}`, statusMessage: errorMessage }] };
  }
  async send(to: string, text: string, at?: Date) {
    if (PreviewMode.isOn()) {
      this.logger.info(`send skipped in a preview: ***${to.slice(-4)} (${text.length} chars)`);
      return true;
    }
    const { phone } = this.#requireOptions();
    if (SignalTestHarness.isRunning()) {
      this.logger.debug(`send suppressed in the signal-test harness: ***${to.slice(-4)}`);
      return true;
    }
    await outsideCall("sms", async () => {
      const { failedMessageList = [] } = await this.#ask({ from: phone, to: to.replace(/-/g, ""), text }, at);
      const [refused] = failedMessageList;
      if (!refused) return;
      const why = [refused.statusCode, refused.statusMessage].filter(Boolean).join(" ").trim();
      throw this.#failed("util.error.textNotSent", to, `the provider refused it: ${why}`);
    });
    //? Never log the text (it carries one-time codes) or the full number.
    this.logger.info(`send: ***${to.slice(-4)} (${text.length} chars)`);
    return true;
  }
  async sendPhoneCode(to: string, phoneCode: string, hash: string) {
    return await this.send(to, `[휴대폰 인증]: 인증번호 ${phoneCode} 를 입력하세요.\n${hash}`);
  }
}
