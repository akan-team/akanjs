import type { MailBrand } from "@libs/util/common";
import { adapt } from "akanjs/service";
import type { ModulesOptions } from "../lib/option";
import { AccountMail, type MailNotice } from "./accountMail";
import type { MailCarrier, MailDelivery, SendMailOptions } from "./emailApi.helper";
import { MailRecipient } from "./mailRecipient";
import { PreviewMode } from "./previewMode";
import { SesMailer, type SesMailerOptions } from "./sesMailer";
import { SignalTestHarness } from "./signalTestHarness";
import { SmtpMailer, type SmtpMailerOptions } from "./smtpMailer";

export type { MailDelivery } from "./emailApi.helper";

interface MailLookOptions {
  fromName?: string; // the name the platform's own mail carries, on its From line and over the letter
  logoPath?: string; // a picture under the site's own address
  lang?: string; // the language its two built-in mails lead with; the app's default unless set
}

export type EmailApiOptions = (SmtpMailerOptions | SesMailerOptions) & MailLookOptions;

export class EmailApi extends adapt("emailApi", ({ env }) => ({
  options: env((options: ModulesOptions) => options.mailer),
})) {
  #carrier: MailCarrier | null = null;

  get configured() {
    if (!this.options) return false;
    if ("address" in this.options) return true;
    const { region, accessKeyId, secretAccessKey, from } = this.options;
    return !!(region && accessKeyId && secretAccessKey && from);
  }
  get sender() {
    if (!this.options) return undefined;
    return "address" in this.options ? (this.options.from ?? this.options.auth.user) : this.options.from;
  }
  //? `address` names an SMTP server; without it the options are the keys of Amazon SES.
  #carrierOf(options: EmailApiOptions): MailCarrier {
    this.#carrier ??= "address" in options ? new SmtpMailer(options, this.logger) : new SesMailer(options, this.logger);
    return this.#carrier;
  }
  #defaultFrom() {
    const { fromName } = this.options ?? {};
    return fromName ? this.#senderNamed(fromName) : this.sender;
  }
  #senderNamed(name: string) {
    return { name, address: MailRecipient.senderOf(this.sender ?? "").address };
  }
  async sendMail(mail: SendMailOptions) {
    return (await this.deliverMail(mail)).isSent;
  }
  async deliverMail(mail: SendMailOptions): Promise<MailDelivery> {
    const carrier = this.options && this.configured ? this.#carrierOf(this.options) : null;
    MailRecipient.assertMail(mail, carrier?.maxRecipientNum);
    const suppressed = { isSent: true, isUnanswered: false, accepted: MailRecipient.listOf(mail), refused: [] };
    if (PreviewMode.isOn()) {
      this.logger.info(`sendMail skipped in a preview: ${MailRecipient.mask(mail.to)}`);
      return suppressed;
    }
    if (!carrier) {
      this.logger.warn(`sendMail skipped, no mailer is configured: ${MailRecipient.mask(mail.to)}`);
      return { isSent: false, isUnanswered: false, accepted: [], refused: [] };
    }
    if (SignalTestHarness.isRunning()) {
      this.logger.debug(`sendMail suppressed in the signal-test harness: ${MailRecipient.mask(mail.to)}`);
      return suppressed;
    }
    return await carrier.deliver({ ...mail, from: mail.from ?? this.#defaultFrom() });
  }
  static isPlainAddress(address: string) {
    return MailRecipient.isPlain(address);
  }
  static recipientOf(address: string) {
    const recipient = address.trim();
    MailRecipient.assertPlain(recipient);
    return recipient;
  }
  static recipientsOf(addresses: string[], { max = 20 }: { max?: number } = {}) {
    const recipients = [...new Set(addresses.map((address) => EmailApi.recipientOf(address)))];
    MailRecipient.assertCount(recipients.length, max);
    return recipients;
  }
  //? The platform account stays the sender: an org's own address is unverified, so it only answers as Reply-To.
  async sendMailOnBehalf(
    { to, subject, html, text }: { to: string; subject: string; html: string; text?: string },
    { name, address }: { name: string; address: string },
  ) {
    if (!MailRecipient.isPlain(to) || !MailRecipient.isPlain(address)) {
      this.logger.warn(
        `sendMailOnBehalf refused an address that is not one plain address: ${MailRecipient.mask([to, address])}`,
      );
      return false;
    }
    return await this.sendMail({
      to,
      subject,
      html,
      text,
      from: this.#senderNamed(name),
      replyTo: { name, address },
    });
  }
  //? An app without a host of its own is told by its name alone, and its mails link nowhere.
  brandOf(host: string): MailBrand {
    const { fromName, logoPath } = this.options ?? {};
    const isHost = /^(localhost|[\w-]+(\.[\w-]+)+)(:\d+)?$/.test(host);
    const siteUrl = isHost ? `${host.startsWith("localhost") ? "http" : "https"}://${host}` : "";
    const logoUrl = siteUrl && logoPath ? `${siteUrl}${logoPath}` : undefined;
    return { name: fromName || host, siteUrl, logoUrl };
  }
  async sendPasswordResetMail(to: string, password: string, host: string, from?: string, signinUrl?: string) {
    const brand = this.brandOf(host);
    const mail = AccountMail.passwordReset(to, password, signinUrl ?? brand.siteUrl, {
      brand,
      lang: this.options?.lang,
    });
    return await this.sendMail({ to, ...mail, ...(from ? { from } : {}) });
  }
  async sendNotice(to: string, notice: MailNotice, host: string) {
    const mail = AccountMail.notice(notice, { brand: this.brandOf(host), lang: this.options?.lang });
    return await this.sendMail({ to, ...mail });
  }
  async sendVerificationCodeMail(to: string, code: string, host: string, from?: string) {
    const mail = AccountMail.code(code, { brand: this.brandOf(host), lang: this.options?.lang });
    return await this.sendMail({ to, ...mail, ...(from ? { from } : {}) });
  }
}
