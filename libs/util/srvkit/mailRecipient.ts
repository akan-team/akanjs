import { Err } from "../lib/dict";
import type { Address, SendMailOptions } from "./emailApi.helper";

export class MailRecipient {
  //? One bare address and nothing else: a list, a display name or a group packed into one entry is several recipients a
  //? count of the list never sees, and a line break is a header of the sender's own.
  static readonly #plain = /^[^\s@,;:<>()[\]"\\]+@[^\s@,;:<>()[\]"'\\][^\s@,;:<>()[\]"'\\.]*\.[^\s@,;:<>()[\]"'\\]+$/;

  static entriesOf(input: SendMailOptions["to"]): (string | Address)[] {
    return Array.isArray(input) ? input.flatMap((entry) => MailRecipient.entriesOf(entry)) : input ? [input] : [];
  }
  static senderOf(text: string): Address {
    const at = text.endsWith(">") ? text.lastIndexOf("<") : -1;
    if (at < 0) return { name: "", address: text };
    return {
      name: text
        .slice(0, at)
        .trim()
        .replace(/^"(.*)"$/, "$1"),
      address: text.slice(at + 1, -1),
    };
  }
  static addressOf(entry: string | Address) {
    return typeof entry === "string" ? entry : (entry.address ?? "");
  }
  static listOf({ to, cc, bcc }: Pick<SendMailOptions, "to" | "cc" | "bcc">) {
    return [to, cc, bcc].flatMap((input) => MailRecipient.entriesOf(input).map(MailRecipient.addressOf));
  }
  static #isWithinLength(address: string) {
    return address.length <= 254 && address.indexOf("@") <= 64;
  }
  static isPlain(address: string) {
    return MailRecipient.#isWithinLength(address) && MailRecipient.#plain.test(address);
  }
  static assertPlain(address: string) {
    if (!MailRecipient.#isWithinLength(address)) throw new Err("util.error.recipientTooLong");
    if (!MailRecipient.#plain.test(address)) throw new Err("util.error.invalidRecipient", { address });
  }
  static assertCount(count: number, max: number) {
    if (count > max) throw new Err("util.error.tooManyRecipients", { max });
  }
  static assertMail(mail: SendMailOptions, max = Number.POSITIVE_INFINITY) {
    const envelope = mail.envelope ?? {};
    for (const input of [mail.to, mail.cc, mail.bcc, envelope.to, envelope.cc, envelope.bcc])
      for (const entry of MailRecipient.entriesOf(input)) {
        const address = MailRecipient.addressOf(entry);
        if (typeof entry !== "string" && (entry.group || /[\r\n]/.test(entry.name ?? "")))
          throw new Err("util.error.invalidRecipient", { address });
        MailRecipient.assertPlain(address);
      }
    MailRecipient.assertCount(MailRecipient.listOf(mail.envelope ?? mail).length, max);
  }
  static mask(to: SendMailOptions["to"]) {
    return MailRecipient.entriesOf(to)
      .flatMap((entry) => (typeof entry === "string" ? entry.split(",") : [MailRecipient.addressOf(entry)]))
      .map((address) => `***@${address.split("@").at(-1)?.replace(/[>\s]/g, "") ?? ""}`)
      .join(",");
  }
  //? A server's refusal repeats the address it refused.
  static maskText(text: string) {
    return text.replace(/[^\s@<>"'(),;:]+@?/g, (run) => (run.endsWith("@") ? "***@" : run));
  }
}
