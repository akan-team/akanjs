import type { Logger } from "akanjs/common";
import { outsideCall } from "akanjs/server";
import { AwsSigV4 } from "./awsSigV4";
import type { Address, MailCarrier, MailDelivery, SendMailOptions } from "./emailApi.helper";
import { MailRecipient } from "./mailRecipient";

export interface SesMailerOptions {
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  //? SES refuses a From outside the identities it verified, and the IAM key is scoped to those identities.
  from: string;
}

export class SesMailer implements MailCarrier {
  static readonly #timeoutMs = 15_000;
  static readonly #simpleKeys = new Set(["to", "cc", "bcc", "from", "replyTo", "subject", "html", "text"]);
  static readonly throttleRetryNum = 2;
  static throttleDelayMs = 1000;
  //? One SES message takes at most 50 recipients across To, Cc and Bcc.
  readonly maxRecipientNum = 50;
  readonly #options: SesMailerOptions;
  readonly #logger: Logger;

  constructor(options: SesMailerOptions, logger: Logger) {
    this.#options = options;
    this.#logger = logger;
  }

  //? SES copies the display name into the header as given; an RFC 2047 word keeps Korean, quotes and commas intact.
  static #headerAddressOf(entry: string | Address) {
    if (typeof entry === "string") return entry;
    const name = (entry.name ?? "").replace(/[\r\n]+/g, " ").trim();
    const address = MailRecipient.addressOf(entry);
    return name ? `=?UTF-8?B?${Buffer.from(name, "utf8").toString("base64")}?= <${address}>` : address;
  }
  static #headerAddressesOf(input: SendMailOptions["to"]) {
    return MailRecipient.entriesOf(input).map((entry) => SesMailer.#headerAddressOf(entry));
  }
  static #isSimple(mail: SendMailOptions) {
    const isText = (body: unknown) => body === undefined || typeof body === "string";
    const keys = Object.entries(mail).flatMap(([key, value]) => (value === undefined ? [] : [key]));
    return keys.every((key) => SesMailer.#simpleKeys.has(key)) && isText(mail.html) && isText(mail.text);
  }
  static async #contentOf(mail: SendMailOptions) {
    if (SesMailer.#isSimple(mail)) {
      const partOf = (data: unknown) => ({ Data: data, Charset: "UTF-8" });
      const { subject = "", html, text } = mail;
      const Body = { ...(html ? { Html: partOf(html) } : {}), ...(text ? { Text: partOf(text) } : {}) };
      return { Simple: { Subject: partOf(subject.replace(/[\r\n]+/g, " ")), Body } };
    }
    const { createTransport } = await import("nodemailer");
    //? A mail built without being sent keeps its `Bcc` line, which every recipient would read.
    const letter = { ...mail, bcc: undefined };
    const { message } = await createTransport({ streamTransport: true, buffer: true }).sendMail(letter);
    return { Raw: { Data: (message as Buffer).toString("base64") } };
  }
  static async #requestOf(mail: SendMailOptions) {
    const { to, cc, bcc } = mail.envelope ?? mail;
    const CcAddresses = SesMailer.#headerAddressesOf(cc);
    const BccAddresses = SesMailer.#headerAddressesOf(bcc);
    const ReplyToAddresses = SesMailer.#headerAddressesOf(mail.replyTo);
    const from = typeof mail.from === "string" ? MailRecipient.senderOf(mail.from) : mail.from;
    const [FromEmailAddress] = SesMailer.#headerAddressesOf(from);
    const Content = await SesMailer.#contentOf(mail);
    return {
      FromEmailAddress,
      Destination: {
        ToAddresses: SesMailer.#headerAddressesOf(to),
        ...(CcAddresses.length ? { CcAddresses } : {}),
        ...(BccAddresses.length ? { BccAddresses } : {}),
      },
      ...("Simple" in Content && ReplyToAddresses.length ? { ReplyToAddresses } : {}),
      Content,
    };
  }
  async #post(body: string) {
    const { region, accessKeyId, secretAccessKey } = this.#options;
    const [host, path] = [`email.${region}.amazonaws.com`, "/v2/email/outbound-emails"];
    const content = { method: "POST", host, path, headers: { "content-type": "application/json" }, body };
    for (let attempt = 0; ; attempt++) {
      const headers = AwsSigV4.sign({ ...content, region, service: "ses", accessKeyId, secretAccessKey });
      const signal = AbortSignal.timeout(SesMailer.#timeoutMs);
      const res = await fetch(`https://${host}${path}`, { method: "POST", headers, body, signal });
      if (res.status !== 429 || attempt >= SesMailer.throttleRetryNum) return res;
      await Bun.sleep(SesMailer.throttleDelayMs * (attempt + 1));
    }
  }
  static #mayHaveGone(error: unknown) {
    const { name, code } = error as { name?: string; code?: unknown };
    return name === "TimeoutError" || ["ECONNRESET", "EPIPE"].includes(String(code));
  }
  //? A throttled mail was not taken and is offered again; one whose answer was lost may be on its way and never is.
  async deliver(mail: SendMailOptions): Promise<MailDelivery> {
    const notSent = { isSent: false, isUnanswered: false, accepted: [], refused: [] };
    try {
      const letter = JSON.stringify(await SesMailer.#requestOf(mail));
      const res = await outsideCall("mail", async () => await this.#post(letter), {
        outcomeOfAnswer: ({ ok }) => (ok ? "ok" : "failed"),
      });
      const answer = (await res.json().catch(() => ({}))) as { MessageId?: string; message?: string };
      if (res.ok) {
        this.#logger.debug(`sendMail: ${MailRecipient.mask(mail.to)} ${answer.MessageId ?? ""}`);
        return { ...notSent, isSent: true, accepted: MailRecipient.listOf(mail.envelope ?? mail) };
      }
      const type = res.headers.get("x-amzn-errortype")?.split(":")[0] ?? "unknown";
      this.#logger.error(
        `SES did not take a mail: ${res.status} ${type} ${MailRecipient.maskText(answer.message ?? "")}`,
      );
      return { ...notSent, isUnanswered: res.status >= 500 };
    } catch (error) {
      const isUnanswered = SesMailer.#mayHaveGone(error);
      const why = MailRecipient.maskText(error instanceof Error ? error.message : String(error));
      this.#logger.error(isUnanswered ? `sendMail: the mail may or may not have gone: ${why}` : `sendMail: ${why}`);
      return { ...notSent, isUnanswered };
    }
  }
}
