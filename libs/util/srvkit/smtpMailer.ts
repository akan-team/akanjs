import type { Logger } from "akanjs/common";
import { outsideCall } from "akanjs/server";
import type { MailCarrier, MailDelivery, SendMailOptions, SMTPSentMessageInfo, Transporter } from "./emailApi.helper";
import { MailRecipient } from "./mailRecipient";

export interface SmtpMailerOptions {
  address: string;
  //? Ignored (the transport is `address` and `port`); optional so env files that still set it type-check.
  service?: unknown;
  port?: number; // 587 unless set
  secure?: boolean; // TLS from the first byte, as port 465 speaks; elsewhere the connection turns to it by STARTTLS
  //? `false` sends mail and login unencrypted to a server without STARTTLS: only for a mail catcher on this machine.
  requireTLS?: boolean;
  auth: { user: string; pass: string };
  //? The relay rejects or silently drops mail whose From is not a sender it verified; the SMTP login may not be one.
  from?: string;
}

export class SmtpMailer implements MailCarrier {
  static readonly #timeoutMs = 20_000;
  static #nodemailerLoad: Promise<typeof import("nodemailer")> | null = null;
  readonly maxRecipientNum = Number.POSITIVE_INFINITY;
  readonly #options: SmtpMailerOptions;
  readonly #logger: Logger;
  #transportLoad: Promise<Transporter<SMTPSentMessageInfo>> | null = null;

  constructor(options: SmtpMailerOptions, logger: Logger) {
    this.#options = options;
    this.#logger = logger;
  }

  #transport(): Promise<Transporter<SMTPSentMessageInfo>> {
    const { address, auth, port = 587, secure = port === 465, requireTLS = true } = this.#options;
    const timeout = SmtpMailer.#timeoutMs;
    SmtpMailer.#nodemailerLoad ??= import("nodemailer");
    this.#transportLoad ??= SmtpMailer.#nodemailerLoad.then(({ createTransport }) =>
      createTransport({
        host: address,
        port,
        secure,
        requireTLS,
        auth,
        dnsTimeout: timeout,
        connectionTimeout: timeout,
        greetingTimeout: timeout,
        socketTimeout: timeout,
      }),
    );
    return this.#transportLoad;
  }
  //? Without a reply code the server went silent or away. Before its greeting it had nothing; after that nodemailer does
  //? not say how far the mail was.
  static #mayHaveGone(error: unknown) {
    const { code, responseCode, timeoutType, originalCode } = error as {
      code?: string;
      responseCode?: number;
      timeoutType?: string;
      originalCode?: string;
    };
    if (responseCode) return false;
    if (code === "ETIMEDOUT") return !timeoutType || timeoutType === "SOCKET_TIMEOUT";
    return code === "ECONNECTION" || (code === "ESOCKET" && ["ECONNRESET", "EPIPE"].includes(originalCode ?? ""));
  }
  //? Handed over once and never again: a mail whose answer was lost may be on its way.
  async deliver(mail: SendMailOptions): Promise<MailDelivery> {
    try {
      const transport = await this.#transport();
      const {
        accepted,
        rejected: refused = [],
        rejectedErrors = [],
      } = await outsideCall("mail", async () => await transport.sendMail(mail));
      this.#logger.debug(`sendMail: ${MailRecipient.mask(mail.to)} ${accepted.length}`);
      if (refused.length)
        this.#logger.warn(
          `sendMail: ${refused.length} of ${accepted.length + refused.length} recipients refused: ${MailRecipient.mask(refused)} (${rejectedErrors.map(({ responseCode }) => responseCode)})`,
        );
      return { isSent: !!accepted.length, isUnanswered: false, accepted, refused };
    } catch (error) {
      const isUnanswered = SmtpMailer.#mayHaveGone(error);
      const why = MailRecipient.maskText(error instanceof Error ? error.message : String(error));
      this.#logger.error(isUnanswered ? `sendMail: the mail may or may not have gone: ${why}` : why);
      const { rejected: refused = [] } = error as { rejected?: string[] };
      return { isSent: false, isUnanswered, accepted: [], refused };
    }
  }
}
