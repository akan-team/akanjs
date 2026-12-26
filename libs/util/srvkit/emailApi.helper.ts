import type { SendMailOptions } from "nodemailer";

export type { Address, SendMailOptions, SMTPSentMessageInfo, Transporter } from "nodemailer";

export interface MailDelivery {
  isSent: boolean; // the server took the mail for one recipient at least
  isUnanswered: boolean; // the server went silent or away and may have had the mail by then, so it may still arrive
  accepted: string[];
  refused: string[];
}

export interface MailCarrier {
  readonly maxRecipientNum: number;
  deliver: (mail: SendMailOptions) => Promise<MailDelivery>;
}
